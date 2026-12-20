// PROTOTYPE, throwaway. `node prototype/adapter-contract/run.ts [--verbose] [--only=openx|smaato|kargo]`
// (Node 23+, no install).
// 1. Runs each port's Server part against that bidder's own PBS-Go fixtures, through core-sim.
// 2. Runs each port's Browser part on Prebid.js-shaped input and prints what it sends.
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { AdapterCode, AdapterManifest, BidRequest, Imp } from './contract.ts';
import { contextFor, renderSync, runBidder, type CoreOptions, type MockHttp } from './core-sim.ts';
import { manifest as openxManifest } from './openx/manifest.ts';
import { openx } from './openx/adapter.ts';
import { manifest as smaatoManifest } from './smaato/manifest.ts';
import { smaato } from './smaato/adapter.ts';
import { manifest as kargoManifest } from './kargo/manifest.ts';
import { kargoServer } from './kargo/server.ts';
import { kargoBrowser } from './kargo/browser.ts';

const verbose = process.argv.includes('--verbose');
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);

interface Suite {
  name: string; manifest: AdapterManifest<any>; server: AdapterCode<any, {}, any>;
  endpoint?: string; now?: number;
  knownDifferences: Record<string, string>;
  /** Fixture files whose input PBS-Go accepts but Prebid Unified's Core can't (see notes). */
  adapt?: (fx: any) => void;
}

const VIDEO_ENTRY = 'ad pods keyed on PBS\'s /openrtb2/video entry point (dropped, ADR 0004); Smaato pods would key on OpenRTB 2.6 podid instead';
const suites: Suite[] = [
  {
    name: 'openx', manifest: openxManifest, server: openx,
    knownDifferences: { 'fledge.json': 'PAAPI auction configs: no PAAPI output in the contract; bids match' },
  },
  {
    name: 'smaato', manifest: smaatoManifest, server: smaato,
    endpoint: 'https://prebid/bidder', now: Date.UTC(2021, 5, 25, 10, 0, 0),
    knownDifferences: {
      'supplemental--currency-conversion-not-found.json': 'no rate for the floor: Core drops the floor (Prebid.js rule) instead of failing the bidder (PBS-Go)',
      'supplemental--no-imp-request.json': 'Core never calls an Adapter with no imps (a Host gap, as in prebid-core)',
      'supplemental--outdated-expires-header-response.json': 'expired bid: exp 0 is kept (expire now); PBS-Go\'s omitempty drops it, so the expired bid gets the default TTL (a PBS-Go bug)',
      ...Object.fromEntries(readdirSync(new URL('./fixtures/pbs-go-smaato/', import.meta.url))
        .filter(f => f.startsWith('video')).map(f => [f, VIDEO_ENTRY])),
    },
  },
  {
    name: 'kargo', manifest: kargoManifest, server: kargoServer, endpoint: 'http://example.com/bid',
    knownDifferences: {
      'supplemental--status-bad-request.json': 'fixture imp has no media type: PBS\'s own request validation rejects that before any Adapter, and so does Core',
    },
    // Kargo's fixtures carry no bidder params (imp.ext.adSlotID, not imp.ext.bidder), which real
    // PBS never sends. Give each imp placeholder params and expect them echoed in imp.ext.bidder.
    adapt(fx) {
      fx.mockBidRequest.imp.forEach((imp: any, i: number) => {
        if (imp.ext?.bidder) return;
        const params = { placementId: 'fixture-placeholder' };
        imp.ext = { ...imp.ext, bidder: params };
        for (const c of fx.httpCalls ?? []) {
          const e = c.expectedRequest.body.imp[i]; e.ext = { ...e.ext, bidder: params };
        }
      });
    },
  },
];

console.log('\n== 1. Server parts vs each bidder\'s PBS-Go fixtures ==');
console.log('   pass  = request URI/body/impIDs, bids, type, currency and video JSON-equal');
console.log('   pass* = also expected an error, and one was produced (error text is Core\'s, not PBS-Go\'s)');
console.log('   KD    = a written Known Difference\n');
const totals: string[] = [];
for (const s of suites) {
  if (only && only !== s.name) continue;
  const dir = new URL(`./fixtures/pbs-go-${s.name}/`, import.meta.url);
  const tally = { pass: 0, 'pass*': 0, KD: 0, FAIL: 0 };
  console.log(`  -- ${s.name} --`);
  for (const f of readdirSync(dir).sort()) {
    const fx = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    s.adapt?.(fx);
    const calls = fx.httpCalls ?? [];
    const rates = fx.mockBidRequest.ext?.prebid?.currency?.rates;
    const opts: CoreOptions = { endpointOverride: s.endpoint, now: s.now, rates };
    const out = runBidder(s.manifest, s.server, 'server', fx.mockBidRequest, (_r, i) => toMock(calls[i]?.mockResponse), opts);
    const problems: string[] = [];

    if (out.sent.length !== calls.length) problems.push(`sent ${out.sent.length} requests, fixture expects ${calls.length}`);
    out.sent.forEach((sent, i) => {
      const exp = calls[i]?.expectedRequest; if (!exp) return;
      if (sent.url !== exp.uri) problems.push(`uri ${sent.url} != ${exp.uri}`);
      if (!isDeepStrictEqual(json(sent.body), exp.body)) problems.push(`body ${i} differs:\n          got ${JSON.stringify(sent.body)}\n          exp ${JSON.stringify(exp.body)}`);
      if (exp.impIDs && !isDeepStrictEqual(sent.impIds, exp.impIDs)) problems.push(`impIDs ${sent.impIds} != ${exp.impIDs}`);
    });
    const expBids = (fx.expectedBidResponses ?? []).flatMap((r: { bids: any[] }) => r.bids);
    const got = out.bids.map(b => ({ bid: json(b.bid), type: b.type, ...(b.video ? { video: b.video } : {}) }));
    const exp = expBids.map((b: any) => ({ bid: json(b.bid), type: b.type, ...(b.video ? { video: { duration: b.video.duration ?? 0, primaryCategory: b.video.primary_category ?? '' } } : {}) }));
    if (!isDeepStrictEqual(got.map(g => ({ ...g, video: exp.some((e: any) => e.video) ? g.video : undefined })), exp.map((e: any) => ({ ...e, video: e.video })))) {
      problems.push(`bids differ:\n          got ${JSON.stringify(got)}\n          exp ${JSON.stringify(exp)}`);
    }
    const expCur = fx.expectedBidResponses?.[0]?.currency;
    if (expCur && out.bids.length && expCur !== out.currency) problems.push(`currency ${out.currency} != ${expCur}`);

    const expectsErr = (fx.expectedMakeRequestsErrors ?? []).length + (fx.expectedMakeBidsErrors ?? []).length > 0;
    const producedErr = out.errors.length + out.dropped.length > 0;
    if (expectsErr && !producedErr) problems.push(`expected an error: ${JSON.stringify([...(fx.expectedMakeRequestsErrors ?? []), ...(fx.expectedMakeBidsErrors ?? [])].map(e => e.value))}`);

    const kd = s.knownDifferences[f];
    const status: keyof typeof tally = kd ? 'KD' : problems.length ? 'FAIL' : expectsErr ? 'pass*' : 'pass';
    tally[status]++;
    if (status !== 'pass' || verbose) {
      console.log(`    ${status.padEnd(5)} ${f}${kd ? `\n          (${kd})` : ''}`);
      if (status === 'FAIL' || verbose) problems.forEach(p => console.log(`        - ${p}`));
      if (status === 'pass*' || verbose) console.log(`          ours: ${[...out.dropped.map(d => d.reason), ...out.errors.map(e => e.message)].join(' | ')}\n          PBS-Go: ${[...(fx.expectedMakeRequestsErrors ?? []), ...(fx.expectedMakeBidsErrors ?? [])].map(e => e.value).join(' | ')}`);
    }
  }
  const line = `${s.name}: ${tally.pass} pass, ${tally['pass*']} pass*, ${tally.KD} KD, ${tally.FAIL} fail (of ${Object.values(tally).reduce((a, b) => a + b)})`;
  console.log(`    => ${line}\n`);
  totals.push(line);
}

// ------------------------------------------------------------------------------------------------
console.log('== 2. Browser parts on Prebid.js-shaped input ==\n');

// What Browser Core makes of pbjs ad units before any Adapter runs (toy converter).
function browserRequest(units: { code: string; banner?: number[][]; video?: Imp['video']; native?: object; floor?: [number, string]; bidder: string; params: object }[]): BidRequest {
  return {
    id: 'auction-1', at: 1, cur: ['USD'], tmax: 1500,
    source: { tid: 'tid-123' },
    site: { page: 'https://example.com/article', domain: 'example.com', cat: ['IAB12'] },
    device: { ua: 'Mozilla/5.0', w: 1440, h: 900, sua: { browsers: [{ brand: 'Chrome', version: ['140'] }], mobile: 0, platform: { brand: 'macOS' } } },
    regs: { gdpr: 1, us_privacy: '1YNN' }, user: { consent: 'CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA', eids: [{ source: 'pubcid.org', uids: [{ id: 'abc', atype: 1 }] }] },
    imp: units.map((u): Imp => ({
      id: `imp-${u.code}`,
      ...(u.banner ? { banner: { format: u.banner.map(([w, h]) => ({ w, h })) } } : {}),
      ...(u.video ? { video: u.video } : {}),
      ...(u.native ? { native: { request: JSON.stringify(u.native), ver: '1.2' } } : {}),
      ...(u.floor ? { bidfloor: u.floor[0], bidfloorcur: u.floor[1] } : {}),
      ext: { gpid: `/1234/${u.code}`, tid: `tid-${u.code}`, prebid: { adunitcode: u.code, bidder: { [u.bidder]: u.params } } },
    })),
  };
}

function showBrowser(title: string, m: AdapterManifest<any>, code: AdapterCode<any, {}, any>, req: BidRequest, respond: (i: number) => MockHttp, opts: CoreOptions = {}) {
  if (only && !title.startsWith(only)) return;
  console.log(`  -- ${title} --`);
  const out = runBidder(m, code, 'browser', req, (_r, i) => respond(i), opts);
  out.dropped.forEach(d => console.log(`    dropped ${d.impId}: ${d.reason}`));
  out.errors.forEach(e => console.log(`    error: ${e.message}`));
  out.sent.forEach((s, i) => {
    console.log(`    request ${i + 1}/${out.sent.length}: ${s.method} ${s.url}`);
    console.log(indent(JSON.stringify(s.body, null, verbose ? 2 : undefined), 6));
  });
  console.log('    bids:');
  out.bids.forEach(b => console.log(`      ${b.bid.impid} ${b.type} ${b.bid.price} ttl=${b.ttl} net=${b.netRevenue} meta=${JSON.stringify(b.meta)}${b.bid.nurl && !b.bid.adm ? ' (VAST URL)' : ''}`));
  return out;
}

showBrowser('openx (browser part, same code as server)', openxManifest, openx, browserRequest([
  { code: 'top', banner: [[728, 90]], floor: [1.2, 'EUR'], bidder: 'openx', params: { delDomain: 'se-demo-d.openx.net', customParams: { key1: 'v1' } } },
  { code: 'video1', video: { mimes: ['video/mp4'], w: 640, h: 480, plcmt: 1 }, bidder: 'openx', params: { unit: '1611023124', delDomain: 'se-demo-d.openx.net', video: { protocols: [2, 3] } } },
]), () => ({ status: 200, body: { cur: 'USD', seatbid: [{ bid: [{ id: 'b1', impid: 'imp-top', price: 2.1, adm: '<div/>', mtype: 1, ext: { dsp_id: '123', buyer_id: '456' } }] }] } }));
console.log();

const now = Date.UTC(2026, 11, 19, 12, 0, 0);
showBrowser('smaato (browser part, same code as server)', smaatoManifest, smaato, browserRequest([
  { code: 'multi', banner: [[300, 250]], video: { mimes: ['video/mp4'], w: 640, h: 480 }, bidder: 'smaato', params: { publisherId: '1100042525', adspaceId: '130563103' } },
]), i => ({
  status: 200,
  headers: { 'x-smt-adtype': i === 0 ? 'Img' : 'Video', 'x-smt-expires': String(now + 120_000) },
  body: { seatbid: [{ seat: 'CM6523', bid: [{ id: `b${i}`, impid: 'imp-multi', price: 0.5 + i, adm: i === 0 ? '<img src="x">' : '<VAST/>', adomain: ['smaato.com'], bidderName: 'smaato', ext: { curls: i === 0 ? ['https://click.example/a b'] : undefined, net: false, duration: 15 } }] }] },
}), { now });
console.log();

const crb = btoa(JSON.stringify({ clientId: 'kargo-client-1', lexId: 'lex-9', syncIds: { '2': 'abc' }, tdID: 'td-1' }));
const kargoOpts: CoreOptions = {
  now,
  storage: { cookies: { krg_crb: JSON.stringify({ v: crb }), other_vendor: 'must-not-leak' }, localStorage: { pageViewId: 'pv-77', pageViewTimestamp: '1766140000000', unrelated: 'x' } },
  page: { viewId: 'core-page-view-1', bidderRequestCount: 2 },
  history: { 'imp-hero': { adUnitRequests: 3, bidderRequests: 3, bidderWins: 1 } },
};
showBrowser('kargo (browser part: its own code, proprietary Kraken format)', kargoManifest, kargoBrowser, browserRequest([
  { code: 'hero', banner: [[300, 250], [300, 600]], floor: [0.9, 'USD'], bidder: 'kargo', params: { placementId: '_m1Xt2E5dez', socialCanvas: { segments: ['s1'] } } },
  { code: 'outstream', video: { mimes: ['video/mp4'], w: 640, h: 360, plcmt: 4 }, bidder: 'kargo', params: { placementId: '_vid9' } },
]), () => ({ status: 200, body: {
  'imp-hero': { cpm: '3.10', width: 300, height: 250, adm: '<div>kargo</div>', creativeID: 'cr-1', targetingCustom: 'deal-7', currency: 'USD', mediaType: 'banner', metadata: { landingPageDomain: ['brand.com'] } },
  'imp-outstream': { cpm: 5, width: 640, height: 360, admUrl: 'https://krk2.kargo.com/vast/1', creativeID: 'cr-2', mediaType: 'video' },
} }), kargoOpts);

if (!only || only === 'kargo') {
  const kctx = contextFor(kargoManifest, 'browser', kargoOpts);
  console.log('    onEvent(timeout) ->', JSON.stringify(kargoBrowser.onEvent!({ type: 'timeout', auctionId: 'tid-123', impIds: ['imp-hero'], timeoutMs: 1500 }, kctx).map(r => `${r.method} ${r.url}`)));
  const storage = { cookies: { krg_crb: kargoOpts.storage!.cookies.krg_crb }, localStorage: {} };
  console.log('    userSyncs (browser code, from storage):', JSON.stringify(kargoBrowser.userSyncs!({ storage, consent: { gdprApplies: true, tcf: 'TCF', usp: '1YNN' } }, kctx)));
  console.log('    userSyncs, us_privacy opt-out:', JSON.stringify(kargoBrowser.userSyncs!({ storage, consent: { usp: '1YYN' } }, kctx)));
  console.log('    /cookie_sync (server, Manifest data):', renderSync(kargoManifest.adapter.userSync.image.url, { gdpr: true, tcf: 'TCF', redirect: 'https://pbs.example/setuid?bidder=kargo&uid=$UID' }));
}

console.log('\n== Summary ==\n' + totals.map(t => '  ' + t).join('\n') + '\n');

function toMock(r: any): MockHttp {
  if (!r) return { status: 599 };
  const headers = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? String(v[0]) : String(v)]));
  return { status: r.status, body: r.body, headers };
}
function json(v: unknown) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function indent(s: string, n: number) { return s.split('\n').map(l => ' '.repeat(n) + l).join('\n'); }
