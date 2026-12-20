// PROTOTYPE, throwaway. `node prototype/adapter-contract/run.ts` (Node 23+, no install).
// 1. Runs the one OpenX port as a Server Adapter against PBS-Go's own OpenX fixtures.
// 2. Runs the same code as a Browser Adapter on what Browser Core makes of Prebid.js ad units.
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { BidRequest, Imp } from './contract.ts';
import { renderSync, runBidder } from './core-sim.ts';
import { manifest } from './openx/manifest.ts';
import { openx } from './openx/adapter.ts';

const dir = new URL('./fixtures/pbs-go-openx/', import.meta.url);
const KNOWN_DIFFERENCES: Record<string, string> = {
  'fledge.json': 'PAAPI auction configs: the contract has no PAAPI output (Privacy Sandbox is retired); bids still match',
};
const show = process.argv.includes('--verbose');

console.log('\n== 1. Server part vs PBS-Go fixtures (JSON-equal request, bids, currency) ==\n');
let pass = 0, kd = 0, fail = 0;
for (const f of readdirSync(dir).sort()) {
  const fx = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  const calls = fx.httpCalls ?? [];
  const out = runBidder(manifest, openx, 'server', fx.mockBidRequest, (_r, i) => calls[i].mockResponse);
  const problems: string[] = [];

  if (out.sent.length !== calls.length) problems.push(`sent ${out.sent.length} requests, fixture expects ${calls.length}`);
  out.sent.forEach((s, i) => {
    const exp = calls[i]?.expectedRequest; if (!exp) return;
    if (s.url !== exp.uri) problems.push(`uri ${s.url} != ${exp.uri}`);
    if (!isDeepStrictEqual(json(s.body), exp.body)) problems.push(`body differs:\n      got ${JSON.stringify(s.body)}\n      exp ${JSON.stringify(exp.body)}`);
    if (exp.impIDs && !isDeepStrictEqual(s.impIds, exp.impIDs)) problems.push('impIDs differ');
  });
  const expBids = (fx.expectedBidResponses ?? []).flatMap((r: { bids: unknown[] }) => r.bids);
  const gotBids = out.bids.map(b => ({ bid: b.bid, type: b.type }));
  const norm = (bs: { bid: unknown; type: string }[]) => bs.map(b => ({ bid: json(b.bid), type: b.type }));
  if (!isDeepStrictEqual(norm(gotBids), norm(expBids))) problems.push(`bids differ:\n      got ${JSON.stringify(gotBids)}\n      exp ${JSON.stringify(expBids)}`);
  const expCur = fx.expectedBidResponses?.[0]?.currency;
  if (expCur && out.bids.length && expCur !== out.currency) problems.push(`currency ${out.currency} != ${expCur}`);
  if ((fx.expectedMakeRequestsErrors ?? []).length || (fx.expectedMakeBidsErrors ?? []).length) problems.push('fixture expects errors (not modelled)');

  const status = problems.length ? 'FAIL' : KNOWN_DIFFERENCES[f] ? 'KD  ' : 'pass';
  if (status === 'pass') pass++; else if (status === 'FAIL') fail++; else kd++;
  console.log(`  ${status} ${f}${KNOWN_DIFFERENCES[f] ? `  (${KNOWN_DIFFERENCES[f]})` : ''}`);
  problems.forEach(p => console.log(`      - ${p}`));
  if (show) console.log(indent(JSON.stringify({ dropped: out.dropped, errors: out.errors, bids: out.bids }, null, 2)));
}
console.log(`\n  ${pass} pass, ${kd} Known Difference, ${fail} fail\n`);

// ------------------------------------------------------------------------------------------------
console.log('== 2. Browser part: the same code on Prebid.js-shaped input ==\n');

// What a page passes today (pbjs.requestBids). Browser Core turns it into OpenRTB *before* any
// Adapter runs; this toy converter stands in for Prebid.js's ortbConverter, promoted to Core.
const adUnits = [
  { code: 'top-leaderboard', mediaTypes: { banner: { sizes: [[728, 90]] } },
    bids: [{ bidder: 'openx', params: { delDomain: 'se-demo-d.openx.net', customParams: { key1: 'v1' }, customFloor: 1.5 } }] },
  { code: 'video1', mediaTypes: { video: { playerSize: [640, 480], context: 'instream', mimes: ['video/mp4'] } },
    bids: [{ bidder: 'openx', params: { unit: '1611023124', delDomain: 'se-demo-d.openx.net', video: { protocols: [2, 3] } } }] },
  { code: 'sidebar', mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [{ bidder: 'openx', params: { unit: '1611023125' } }] }, // no delDomain/platform: schema drops it
  { code: 'native-1', mediaTypes: { native: { ortb: { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 80 } }] } } },
    bids: [{ bidder: 'openx', params: { delDomain: 'se-demo-d.openx.net' } }] }, // native without unit: checkParams drops it
];
const browserRequest: BidRequest = {
  id: 'auction-1', at: 1, cur: ['USD'],
  site: { page: 'https://example.com/article', domain: 'example.com' },
  device: { ua: 'Mozilla/5.0', w: 1440, h: 900 },
  regs: { ext: { gdpr: 1 } }, user: { ext: { consent: 'CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA' } },
  imp: adUnits.map((u): Imp => ({
    id: u.code,
    ...(u.mediaTypes.banner ? { banner: { format: u.mediaTypes.banner.sizes.map(([w, h]) => ({ w, h })) } } : {}),
    ...(u.mediaTypes.video ? { video: { mimes: u.mediaTypes.video.mimes, w: 640, h: 480, placement: 1, plcmt: 1 } } : {}),
    ...(u.mediaTypes.native ? { native: { request: JSON.stringify(u.mediaTypes.native.ortb), ver: '1.2' } } : {}),
    ...(u.code === 'top-leaderboard' ? { bidfloor: 1.2, bidfloorcur: 'EUR' } : {}), // set by the floors module
    ext: { gpid: `/1234/${u.code}`, prebid: { bidder: { openx: u.bids[0].params } } },
  })),
};
const browserOut = runBidder(manifest, openx, 'browser', browserRequest, () => ({
  status: 200,
  body: { id: 'auction-1', cur: 'USD', seatbid: [{ seat: 'openx', bid: [
    { id: 'b1', impid: 'top-leaderboard', price: 2.1, adm: '<div>ad</div>', crid: 'c1', w: 728, h: 90, mtype: 1, adomain: ['brand.com'],
      ext: { dsp_id: '123', buyer_id: '456', brand_id: '789' } },
    { id: 'b2', impid: 'video1', price: 4, adm: '<VAST/>', crid: 'c2', w: 640, h: 480, dur: 30, cat: ['IAB1'] /* no mtype */ },
  ] }] },
}));
console.log('  dropped before the Adapter ran:');
browserOut.dropped.forEach(d => console.log(`    - ${d.impId}: ${d.reason}`));
console.log('\n  outgoing request:');
browserOut.sent.forEach(s => { console.log(`    ${s.method} ${s.url}`); console.log(indent(JSON.stringify(s.body, null, 2), 4)); });
console.log('\n  bids into processed_bidder_response:');
console.log(indent(JSON.stringify(browserOut.bids.map(b => ({ impid: b.bid.impid, price: b.bid.price, type: b.type, meta: b.meta, ttl: b.ttl, netRevenue: b.netRevenue })), null, 2), 4));

console.log('\n  user syncs (Manifest data; Browser fires them, Server answers /cookie_sync with them):');
const consent = { gdpr: true, tcf: 'CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA' };
console.log(`    browser iframe: ${renderSync(manifest.adapter.userSync.iframe.url, consent)}`);
console.log(`    server  iframe: ${renderSync(manifest.adapter.userSync.iframe.url, { ...consent, redirect: 'https://pbs.example/setuid?bidder=openx&uid={OPENX_ID}' })}`);
console.log();

function json(v: unknown) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function indent(s: string, n = 6) { return s.split('\n').map(l => ' '.repeat(n) + l).join('\n'); }
