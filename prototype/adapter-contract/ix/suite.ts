// PROTOTYPE, throwaway.
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { renderSync, type CoreOptions } from '../core-sim.ts';
import { manifest } from './manifest.ts';
import { ixServer } from './server.ts';
import { ixBrowser } from './browser.ts';

const NO_PAAPI = 'PAAPI (protectedAudienceAuctionConfigs): no PAAPI output in the contract';

export const suite: Suite = {
  name: 'ix', manifest, server: ixServer, endpoint: 'http://host/endpoint',
  knownDifferences: {
    'exemplary--fledge.json': `${NO_PAAPI}; bids match`,
    'supplemental--fledge-no-bid.json': `${NO_PAAPI}; no bids either way`,
    'supplemental--bad-fledge.json': `${NO_PAAPI}: PBS-Go fails the whole response on a malformed auction config and drops its bids; the port ignores the config and keeps them`,
    'supplemental--multi-imp-requests-error.json': 'bid for an imp IX was never sent (dropped for invalid params): PBS-Go accepts it because MakeBids sees the unfiltered request; the port sees only what was sent and rejects it as unmatched. Request bodies match',
    'supplemental--bad-response-body.json': 'sim gap, not a contract difference: a wrong-typed BidResponse.id is rejected by Core\'s typed decode (prebid-core #26), which core-sim does not model',
  },
  adapt(fx) {
    // PBS-Go decodes fixture JSON case-insensitively: 3 IX fixtures spell it "httpcalls".
    if (!fx.httpCalls && fx.httpcalls) fx.httpCalls = fx.httpcalls;
    // ext.ixdiag.pbsp/pbsv name the implementation and its version ("go", "unknown" in PBS-Go tests).
    // Prebid Unified reports its own: a blanket, intended difference, applied to every fixture.
    for (const c of fx.httpCalls ?? []) {
      const d = c.expectedRequest?.body?.ext?.ixdiag;
      if (d) { d.pbsp = 'unified'; d.pbsv = '11.0.0'; }
    }
  },
  browser() {
    const opts: CoreOptions = {
      now: Date.UTC(2026, 11, 19, 12, 0, 0),
      config: { firstPartyData: { ab: 'test-b' } },
      storage: { cookies: {}, localStorage: { ix_features: JSON.stringify({ expiry: Date.UTC(2026, 11, 19, 13), features: { pbadslot: { activated: true } } }), other: 'must-not-leak' } },
      // Per-size floors from the floors module: what imp.bidfloor alone can't carry.
      floors: {
        'imp-top': [
          { mediaType: 'banner', w: 300, h: 250, floor: 1.2, currency: 'USD' },
          { mediaType: 'banner', w: 300, h: 600, floor: 2.5, currency: 'USD' },
          { mediaType: 'video', w: 640, h: 360, floor: 4, currency: 'USD' },
        ],
      },
    };
    const req = browserRequest([
      { code: 'top', banner: [[300, 250], [300, 600]], video: { mimes: ['video/mp4'], w: 640, h: 360, plcmt: 4, minduration: 5, maxduration: 30, protocols: [2, 3] }, bidder: 'ix', params: { siteId: '123456', id: 'slot-1' } },
      { code: 'native-1', native: { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 80 } }] }, bidder: 'ix', params: { siteId: 123456, bidFloor: 0.5, bidFloorCur: 'USD' } },
      { code: 'bad', banner: [[728, 90]], bidder: 'ix', params: { size: [728, 90] } }, // no siteId, no exchangeId
    ]);
    const out = showBrowser('ix (browser part: its own code, IX dialect, prices in cents)', manifest, ixBrowser, req, () => ({
      status: 200,
      body: {
        cur: 'USD',
        ext: { features: { pbadslot: { activated: false } }, videoplayerurl: 'https://js-sec.indexww.com/htv/video-player.js' },
        seatbid: [{ seat: '958', bid: [
          { id: 'b1', impid: 'imp-top', price: 250, adm: '<div>ix</div>', w: 300, h: 600, mtype: 1, crid: 'c1', adomain: ['brand.com'], ext: { dspid: 50, advbrandid: 7, advbrand: 'Brand' } },
          { id: 'b2', impid: 'imp-top', price: 420, adm: '<VAST/>', mtype: 2, crid: 'c2', exp: 1200 },
          { id: 'b3', impid: 'imp-native-1', price: 90, adm: JSON.stringify({ native: { assets: [{ id: 1, title: { text: 'Hi' } }] } }), crid: 'c3' },
        ] }],
      },
    }), opts);
    console.log(`    storage writes: ${JSON.stringify(out.storageWrites)}`);
    console.log(`    renderers: ${JSON.stringify(out.bids.filter(b => b.renderer).map(b => b.renderer))}`);
    console.log(`    browser iframe sync (Manifest data): ${renderSync('https://js-sec.indexww.com/um/ixmatch.html', {})}`);
  },
};
