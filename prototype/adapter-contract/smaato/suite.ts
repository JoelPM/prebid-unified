// PROTOTYPE, throwaway.
import { readdirSync } from 'node:fs';
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { manifest } from './manifest.ts';
import { smaato } from './adapter.ts';

const VIDEO_ENTRY = 'ad pods keyed on PBS\'s /openrtb2/video entry point (dropped, ADR 0004); Smaato pods would key on OpenRTB 2.6 podid instead';

export const suite: Suite = {
  name: 'smaato', manifest, server: smaato,
  endpoint: 'https://prebid/bidder', now: Date.UTC(2021, 5, 25, 10, 0, 0),
  knownDifferences: {
    'supplemental--currency-conversion-not-found.json': 'no rate for the floor: Core drops the floor (Prebid.js rule) instead of failing the bidder (PBS-Go)',
    'supplemental--no-imp-request.json': 'Core never calls an Adapter with no imps (a Host gap, as in prebid-core)',
    'supplemental--outdated-expires-header-response.json': 'expired bid: exp 0 is kept (expire now); PBS-Go\'s omitempty drops it, so the expired bid gets the default TTL (a PBS-Go bug)',
    ...Object.fromEntries(readdirSync(new URL('../fixtures/pbs-go-smaato/', import.meta.url)).filter(f => f.startsWith('video')).map(f => [f, VIDEO_ENTRY])),
  },
  browser() {
    const now = Date.UTC(2026, 11, 19, 12, 0, 0);
    showBrowser('smaato (browser part, same code as server)', manifest, smaato, browserRequest([
      { code: 'multi', banner: [[300, 250]], video: { mimes: ['video/mp4'], w: 640, h: 480 }, bidder: 'smaato', params: { publisherId: '1100042525', adspaceId: '130563103' } },
    ]), i => ({
      status: 200,
      headers: { 'x-smt-adtype': i === 0 ? 'Img' : 'Video', 'x-smt-expires': String(now + 120_000) },
      body: { seatbid: [{ seat: 'CM6523', bid: [{ id: `b${i}`, impid: 'imp-multi', price: 0.5 + i, adm: i === 0 ? '<img src="x">' : '<VAST/>', adomain: ['smaato.com'], bidderName: 'smaato', ext: { curls: i === 0 ? ['https://click.example/a b'] : undefined, net: false, duration: 15 } }] }] },
    }), { now });
  },
};
