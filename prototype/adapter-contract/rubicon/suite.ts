// PROTOTYPE, throwaway.
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { manifest } from './manifest.ts';
import { rubiconServer } from './server.ts';
import { rubiconBrowser } from './browser.ts';

const ENDPOINT = manifest.parts.server.endpoint;

export const suite: Suite = {
  name: 'rubicon', manifest, server: rubiconServer,
  knownDifferences: {},
  // PBS-Go's TestJsonSamples builds the adapter with this host config.
  options: () => ({
    config: { xapi: { username: 'xuser', password: 'xpass', tracker: 'pbs-test-tracker' }, externalUrl: 'http://hosturl.com' },
    prebidVersion: '', // version.Ver is empty under `go test`
  }),
  adapt(fx) {
    // 1. PBS-Go's tests use the endpoint "uri", which isn't a URL; Core refuses undeclared origins.
    for (const c of fx.httpCalls ?? []) c.expectedRequest.uri = c.expectedRequest.uri.replace(/^uri/, ENDPOINT);
    // 2. The Adapter gets OpenRTB 2.6. PBS-Go's Rubicon calls ConvertUpTo26 itself; in Prebid Unified
    //    that's Core's job at entrypoint (or a Migration Shim's), so model it here, before Core.
    upTo26(fx.mockBidRequest);
  },
  browser() {
    showBrowser('rubicon (browser part: fastlane GET, its own code)', manifest, rubiconBrowser, browserRequest([
      { code: 'top', banner: [[728, 90], [970, 250], [300, 250]], floor: [1.2, 'EUR'], bidder: 'rubicon', params: { accountId: 14062, siteId: 70608, zoneId: 498816, position: 'atf', inventory: { rating: '5-star', prodtype: ['tech', 'mobile'] }, visitor: { ucat: ['new'] }, keywords: ['a', 'b'] } },
      { code: 'video1', video: { mimes: ['video/mp4'], w: 640, h: 480, protocols: [2, 3], linearity: 1 }, bidder: 'rubicon', params: { accountId: 14062, siteId: 70608, zoneId: 498818, video: { size_id: 201 } } },
    ]), () => ({ status: 200, body: { status: 'ok', ads: [
      { status: 'ok', impression_id: 'imp-uuid-1', size_id: 15, cpm: 1.75, creative_id: 'cr-9', network: 4321, advertiser: 777, deal: 'deal-1', script: 'document.write("ad")', adomain: 'brand.com', bid_cat: ['IAB1', 'IAB2'], targeting: [{ key: 'rpfl_14062', values: ['15_tier0100'] }] },
      { status: 'no-ads' },
    ] } }), { prebidVersion: '11.0.0-unified' });
  },
};

/** Minimal OpenRTB 2.5 -> 2.6 up-conversion (the fields these fixtures use). */
function upTo26(r: any) {
  const move = (from: any, key: string, to: any, toKey = key) => {
    if (from?.[key] !== undefined && to[toKey] === undefined) to[toKey] = from[key];
    if (from) delete from[key];
  };
  if (r.regs?.ext) { move(r.regs.ext, 'gdpr', r.regs); move(r.regs.ext, 'us_privacy', r.regs); if (!Object.keys(r.regs.ext).length) delete r.regs.ext; }
  if (r.user?.ext) { move(r.user.ext, 'consent', r.user); move(r.user.ext, 'eids', r.user); if (!Object.keys(r.user.ext).length) delete r.user.ext; }
  if (r.source?.ext) { move(r.source.ext, 'schain', r.source); if (!Object.keys(r.source.ext).length) delete r.source.ext; }
  for (const imp of r.imp ?? []) {
    const pre = imp.ext?.prebid;
    if (pre?.is_rewarded_inventory === 1 && imp.rwdd === undefined) imp.rwdd = 1;
    if (pre) delete pre.is_rewarded_inventory;
  }
}
