// PROTOTYPE, throwaway.
import { contextFor, renderSync, type CoreOptions } from '../core-sim.ts';
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { manifest } from './manifest.ts';
import { kargoServer } from './server.ts';
import { kargoBrowser } from './browser.ts';

export const suite: Suite = {
  name: 'kargo', manifest, server: kargoServer, endpoint: 'http://example.com/bid',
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
      for (const c of fx.httpCalls ?? []) { const e = c.expectedRequest.body.imp[i]; e.ext = { ...e.ext, bidder: params }; }
    });
  },
  browser() {
    const now = Date.UTC(2026, 11, 19, 12, 0, 0);
    const crb = btoa(JSON.stringify({ clientId: 'kargo-client-1', lexId: 'lex-9', syncIds: { '2': 'abc' }, tdID: 'td-1' }));
    const opts: CoreOptions = {
      now,
      storage: { cookies: { krg_crb: JSON.stringify({ v: crb }), other_vendor: 'must-not-leak' }, localStorage: { pageViewId: 'pv-77', pageViewTimestamp: '1766140000000', unrelated: 'x' } },
      page: { viewId: 'core-page-view-1', bidderRequestCount: 2 },
      history: { 'imp-hero': { adUnitRequests: 3, bidderRequests: 3, bidderWins: 1 } },
    };
    showBrowser('kargo (browser part: its own code, proprietary Kraken format)', manifest, kargoBrowser, browserRequest([
      { code: 'hero', banner: [[300, 250], [300, 600]], floor: [0.9, 'USD'], bidder: 'kargo', params: { placementId: '_m1Xt2E5dez', socialCanvas: { segments: ['s1'] } } },
      { code: 'outstream', video: { mimes: ['video/mp4'], w: 640, h: 360, plcmt: 4 }, bidder: 'kargo', params: { placementId: '_vid9' } },
    ]), () => ({ status: 200, body: {
      'imp-hero': { cpm: '3.10', width: 300, height: 250, adm: '<div>kargo</div>', creativeID: 'cr-1', targetingCustom: 'deal-7', currency: 'USD', mediaType: 'banner', metadata: { landingPageDomain: ['brand.com'] } },
      'imp-outstream': { cpm: 5, width: 640, height: 360, admUrl: 'https://krk2.kargo.com/vast/1', creativeID: 'cr-2', mediaType: 'video' },
    } }), opts);
    const kctx = contextFor(manifest, 'browser', opts);
    console.log('    onEvent(timeout) ->', JSON.stringify(kargoBrowser.onEvent!({ type: 'timeout', auctionId: 'tid-123', impIds: ['imp-hero'], timeoutMs: 1500 }, kctx).map(r => `${r.method} ${r.url}`)));
    const storage = { cookies: { krg_crb: opts.storage!.cookies.krg_crb }, localStorage: {} };
    console.log('    userSyncs (browser code, from storage):', JSON.stringify(kargoBrowser.userSyncs!({ storage, consent: { gdprApplies: true, tcf: 'TCF', usp: '1YNN' } }, kctx)));
    console.log('    userSyncs, us_privacy opt-out:', JSON.stringify(kargoBrowser.userSyncs!({ storage, consent: { usp: '1YYN' } }, kctx)));
    console.log('    /cookie_sync (server, Manifest data):', renderSync(manifest.adapter.userSync.image.url, { gdpr: true, tcf: 'TCF', redirect: 'https://pbs.example/setuid?bidder=kargo&uid=$UID' }));
  },
};
