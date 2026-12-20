// PROTOTYPE, throwaway. Shared harness: each adapter folder has a suite.ts that exports `suite`.
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { AdapterCode, AdapterManifest, BidRequest, Imp } from './contract.ts';
import { runBidder, type CoreOptions, type MockHttp } from './core-sim.ts';

export const verbose = process.argv.includes('--verbose');
export const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);

export interface Suite {
  name: string;
  manifest: AdapterManifest<any>;
  /** The code the server part runs; fixtures are always PBS-Go's, so always the server part. */
  server: AdapterCode<any, {}, any>;
  /** Fixture folder under fixtures/, default `pbs-go-<name>`. */
  fixtures?: string;
  endpoint?: string;
  now?: number;
  knownDifferences: Record<string, string>;
  /** Patch a fixture whose input PBS-Go accepts but real PBS never sends (document why). */
  adapt?: (fx: any, file: string) => void;
  /** Extra Core options per fixture (e.g. a PBS-Go test that sets config). */
  options?: (fx: any, file: string) => Partial<CoreOptions>;
  /** Prints the Browser part on Prebid.js-shaped input. */
  browser?: () => void;
}

export type Tally = { pass: number; 'pass*': number; KD: number; FAIL: number };

export function runFixtureSuite(s: Suite): string {
  const dir = new URL(`./fixtures/${s.fixtures ?? `pbs-go-${s.name}`}/`, import.meta.url);
  const tally: Tally = { pass: 0, 'pass*': 0, KD: 0, FAIL: 0 };
  console.log(`  -- ${s.name} --`);
  for (const f of readdirSync(dir).sort()) {
    const fx = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    s.adapt?.(fx, f);
    const calls = fx.httpCalls ?? [];
    const rates = fx.mockBidRequest.ext?.prebid?.currency?.rates;
    const opts: CoreOptions = { endpointOverride: s.endpoint, now: s.now, rates, ...s.options?.(fx, f) };
    let out;
    try {
      out = runBidder(s.manifest, s.server, 'server', fx.mockBidRequest, (_r, i) => toMock(calls[i]?.mockResponse), opts);
    } catch (e) {
      const kd = s.knownDifferences[f];
      tally[kd ? 'KD' : 'FAIL']++;
      console.log(`    ${kd ? 'KD   ' : 'FAIL '} ${f}${kd ? `\n          (${kd})` : ''}\n        - threw: ${(e as Error).stack?.split('\n').slice(0, 3).join(' | ')}`);
      continue;
    }
    const problems: string[] = [];

    if (out.sent.length !== calls.length) problems.push(`sent ${out.sent.length} requests, fixture expects ${calls.length}`);
    out.sent.forEach((sent, i) => {
      const exp = calls[i]?.expectedRequest; if (!exp) return;
      if (sent.url !== exp.uri) problems.push(`uri ${sent.url} != ${exp.uri}`);
      const body = typeof sent.body === 'string' && typeof exp.body !== 'string' ? tryJson(sent.body) : json(sent.body);
      if (!isDeepStrictEqual(body, exp.body)) problems.push(`body ${i} differs:\n          got ${JSON.stringify(body)}\n          exp ${JSON.stringify(exp.body)}`);
      if (exp.impIDs && !isDeepStrictEqual(sent.impIds, exp.impIDs)) problems.push(`impIDs ${sent.impIds} != ${exp.impIDs}`);
      if (exp.headers) for (const [k, v] of Object.entries(exp.headers as Record<string, string[]>)) {
        const got = Object.entries(sent.headers ?? {}).find(([hk]) => hk.toLowerCase() === k.toLowerCase())?.[1];
        if (got !== v[0]) problems.push(`header ${k}: ${got} != ${v[0]}`);
      }
    });
    const expBids = (fx.expectedBidResponses ?? []).flatMap((r: { bids: any[] }) => r.bids);
    const anyVideo = expBids.some((b: any) => b.video);
    const anySeat = expBids.some((b: any) => b.seat);
    const got = out.bids.map(b => ({ bid: json(b.bid), type: b.type, ...(anyVideo && b.video ? { video: b.video } : {}), ...(anySeat && b.seat ? { seat: b.seat } : {}) }));
    const exp = expBids.map((b: any) => ({
      bid: json(b.bid), type: b.type,
      ...(b.video ? { video: { duration: b.video.duration ?? 0, primaryCategory: b.video.primary_category ?? '' } } : {}),
      ...(b.seat ? { seat: b.seat } : {}),
    }));
    if (!isDeepStrictEqual(got, exp)) problems.push(`bids differ:\n          got ${JSON.stringify(got)}\n          exp ${JSON.stringify(exp)}`);
    const expCur = fx.expectedBidResponses?.[0]?.currency;
    if (expCur && out.bids.length && expCur !== out.currency) problems.push(`currency ${out.currency} != ${expCur}`);

    const expErrs = [...(fx.expectedMakeRequestsErrors ?? []), ...(fx.expectedMakeBidsErrors ?? [])];
    const ours = [...out.dropped.map(d => d.reason), ...out.errors.map(e => e.message)];
    if (expErrs.length && !ours.length) problems.push(`expected an error: ${JSON.stringify(expErrs.map(e => e.value))}`);

    const kd = s.knownDifferences[f];
    const status: keyof Tally = kd ? 'KD' : problems.length ? 'FAIL' : expErrs.length ? 'pass*' : 'pass';
    tally[status]++;
    if (status !== 'pass' || verbose) {
      console.log(`    ${status.padEnd(5)} ${f}${kd ? `\n          (${kd})` : ''}`);
      if (status === 'FAIL' || verbose) problems.forEach(p => console.log(`        - ${p}`));
      if (status === 'pass*' || verbose) console.log(`          ours: ${ours.join(' | ')}\n          PBS-Go: ${expErrs.map(e => e.value).join(' | ')}`);
    }
  }
  const line = `${s.name}: ${tally.pass} pass, ${tally['pass*']} pass*, ${tally.KD} KD, ${tally.FAIL} fail (of ${Object.values(tally).reduce((a, b) => a + b)})`;
  console.log(`    => ${line}\n`);
  return line;
}

/** What Browser Core makes of pbjs ad units before any Adapter runs (toy converter). */
export function browserRequest(units: { code: string; banner?: number[][]; video?: Imp['video']; native?: object; floor?: [number, string]; bidder: string; params: object }[]): BidRequest {
  return {
    id: 'auction-1', at: 1, cur: ['USD'], tmax: 1500,
    source: { tid: 'tid-123' },
    site: { page: 'https://example.com/article', domain: 'example.com', cat: ['IAB12'], publisher: { domain: 'example.com' } },
    device: { ua: 'Mozilla/5.0', w: 1440, h: 900, language: 'en', sua: { browsers: [{ brand: 'Chrome', version: ['140'] }], mobile: 0, platform: { brand: 'macOS' } } },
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

export function showBrowser(title: string, m: AdapterManifest<any>, code: AdapterCode<any, {}, any>, req: BidRequest, respond: (i: number) => MockHttp, opts: CoreOptions = {}) {
  console.log(`  -- ${title} --`);
  const out = runBidder(m, code, 'browser', req, (_r, i) => respond(i), opts);
  out.dropped.forEach(d => console.log(`    dropped ${d.impId}: ${d.reason}`));
  out.errors.forEach(e => console.log(`    error: ${e.message}`));
  out.sent.forEach((s, i) => {
    console.log(`    request ${i + 1}/${out.sent.length}: ${s.method} ${s.url}`);
    if (s.body !== undefined) console.log(indent(typeof s.body === 'string' ? s.body : JSON.stringify(s.body, null, verbose ? 2 : undefined), 6));
  });
  console.log('    bids:');
  out.bids.forEach(b => console.log(`      ${b.bid.impid} ${b.type} ${b.bid.price} ttl=${b.ttl} net=${b.netRevenue} meta=${JSON.stringify(b.meta)}${b.bid.nurl && !b.bid.adm ? ' (VAST URL)' : ''}`));
  return out;
}

export function toMock(r: any): MockHttp {
  if (!r) return { status: 599 };
  const headers = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? String(v[0]) : String(v)]));
  return { status: r.status, body: r.body, headers };
}
export function json(v: unknown) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function tryJson(s: string) { try { return JSON.parse(s); } catch { return s; } }
export function indent(s: string, n: number) { return s.split('\n').map(l => ' '.repeat(n) + l).join('\n'); }
