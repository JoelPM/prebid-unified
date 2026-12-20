// PROTOTYPE, throwaway.
import { contextFor, renderSync } from '../core-sim.ts';
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { manifest } from './manifest.ts';
import { pubmatic } from './adapter.ts';

export const suite: Suite = {
  name: 'pubmatic', manifest, server: pubmatic,
  endpoint: 'https://hbopenbid.pubmatic.com/translator?source=prebid-server',
  knownDifferences: {
    'exemplary--fledge.json': 'PAAPI auction configs: no PAAPI output in the contract; request and bids match',
    'supplemental--app.json': 'PBS-Go reports a spurious "expect { or n" error for every bid without ext (it unmarshals nil bytes); the bid itself matches',
  },
  // Real PBS always sends request.ext (ext.prebid is always set), and PBS-Go only writes
  // wrapper.biddercode when request.ext exists. Fixtures without request.ext get `ext: {}`,
  // and expect biddercode, as every real PBS request would.
  adapt(fx) {
    if (fx.mockBidRequest.ext !== undefined) return;
    fx.mockBidRequest.ext = {};
    for (const c of fx.httpCalls ?? []) {
      const b = c.expectedRequest.body;
      b.ext = { ...b.ext, wrapper: { ...b.ext?.wrapper, biddercode: 'pubmatic' } };
    }
  },
  // What Core would know from the Operator's config and the request before stripping ext.prebid.
  options(fx) {
    const prebid = fx.mockBidRequest.ext?.prebid ?? {};
    const alias = Object.entries(prebid.aliases ?? {}).find(([, to]) => to === 'pubmatic')?.[0];
    const abc = prebid.alternatebiddercodes;
    let alternateBidderCodes: readonly string[] | 'all' | undefined;
    if (abc) {
      const pm = abc.bidders?.pubmatic;
      alternateBidderCodes = abc.enabled && pm?.enabled
        ? (!pm.allowedbiddercodes || (pm.allowedbiddercodes.length === 1 && pm.allowedbiddercodes[0] === '*') ? 'all' : pm.allowedbiddercodes)
        : [];
    }
    return { requestParams: prebid.bidderparams, bidderCode: alias, alternateBidderCodes };
  },
  browser() {
    const now = Date.UTC(2026, 11, 19, 12, 0, 0);
    const opts = { now, alternateBidderCodes: ['groupm'] as const };
    const req = browserRequest([
      { code: 'top', banner: [[728, 90], [970, 250]], floor: [0.8, 'USD'], bidder: 'pubmatic',
        params: { publisherId: ' 156209 ', adSlot: 'top_728x90@728x90', profId: '3486', verId: '1', pmzoneid: 'zone1,zone2', dctr: 'key1=v1|key2=v2', kadfloor: '1.0', deals: ['deal-1234', 'xx'], gender: 'f', yob: '1985', bcat: ['IAB25', 'x'] } },
      { code: 'video1', video: { mimes: ['video/mp4'], w: 640, h: 480, plcmt: 1 }, bidder: 'pubmatic',
        params: { publisherId: '156209', adSlot: 'vid_slot', outstreamAU: 'renderer-unit' } },
    ]);
    showBrowser('pubmatic (browser part, same code as server)', manifest, pubmatic, req, () => ({
      status: 200,
      body: { cur: 'USD', seatbid: [
        { seat: '958', ext: { buyid: 'buyer-77' }, bid: [{ id: 'b1', impid: 'imp-top', price: 2.4, adm: '<div/>', w: 728, h: 90, mtype: 1, dealid: 'deal-1234', adomain: ['brand.com'], cat: ['IAB1', 'IAB2'], ext: { dspid: 6, deal_channel: 1, prebiddealpriority: 3 } }] },
        { seat: '123', bid: [{ id: 'b2', impid: 'imp-video1', price: 4, adm: '<VAST/>', w: 640, h: 480, mtype: 1, ext: { ibv: true, marketplace: 'groupm', video: { duration: 15 } } }] },
      ] },
    }), opts);
    const ctx = contextFor(manifest, 'browser', opts);
    const params = req.imp.map(i => (i.ext as any).prebid.bidder.pubmatic);
    console.log('    userSyncs (browser hook, needs params):', JSON.stringify(pubmatic.userSyncs!({ consent: { gdprApplies: true, tcf: 'TCF', usp: '1YNN' }, params }, ctx)));
    console.log('    /cookie_sync (server, Manifest data):', renderSync(manifest.adapter.userSync.image.url, { gdpr: true, tcf: 'TCF', redirect: 'https://pbs.example/setuid?bidder=pubmatic&uid=#PMUID' }));
    console.log('    onBidWon: not ported (it only feeds cpmAdjustment, module state sent on the next request)');
  },
};
