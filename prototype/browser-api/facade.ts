// PROTOTYPE, throwaway. Feasibility sketch of the `pbjs` facade (Migration Shim, ADR 0004) over
// the native API in api.ts. Not complete: enough to show that every pbjs call in page.pbjs.js
// translates, and where the facade has to keep state the native API deliberately doesn't.
//
// Frozen at a named Prebid.js version; anything it can't map is a Known Difference.

import type { AdUnit, AuctionResult, Events, EventName, Prebid, PrebidBid, Ext } from './api.ts';

interface LegacyBid { bidder: string; params: Ext; ortb2Imp?: Ext }
interface LegacyAdUnit {
  code: string;
  mediaTypes: {
    banner?: { sizes: [number, number][] | [number, number]; pos?: number };
    video?: { context?: 'instream' | 'outstream' | 'adpod'; playerSize?: [number, number] | [number, number][]; [k: string]: unknown };
    native?: { ortb?: Ext; [k: string]: unknown };
  };
  bids: LegacyBid[];
  ortb2Imp?: Ext & { ext?: Ext };
  renderer?: unknown;
}

/** The legacy shape -> OpenRTB imp. This is the conversion ADR 0006 gave Core; it lives here now. */
function toImp(u: LegacyAdUnit): AdUnit {
  const bidder: Record<string, Ext | Ext[]> = {};
  for (const b of u.bids) {
    const prev = bidder[b.bidder];
    bidder[b.bidder] = prev === undefined ? b.params : ([] as Ext[]).concat(prev, b.params);
    // b.ortb2Imp (per-bidder imp FPD) has no native home -> Known Difference, or PageRequest.bidders.
  }
  const sizes = (s: [number, number][] | [number, number]) =>
    (typeof s[0] === 'number' ? [s as [number, number]] : (s as [number, number][])).map(([w, h]) => ({ w, h }));
  const imp: AdUnit = {
    id: u.code,
    ext: { ...(u.ortb2Imp?.ext ?? {}), prebid: { bidder } },
  };
  if (u.mediaTypes.banner) imp.banner = { format: sizes(u.mediaTypes.banner.sizes) };
  if (u.mediaTypes.video) {
    const { context, playerSize, ...rest } = u.mediaTypes.video;
    const [ps] = playerSize ? sizes(playerSize) : [];
    imp.video = { mimes: [], ...(rest as object), w: ps?.w, h: ps?.h, plcmt: (rest['plcmt'] as number) ?? (context === 'outstream' ? 4 : 1) };
  }
  // native: legacy native asset shorthand -> OpenRTB native request JSON (Prebid.js already has this).
  return imp;
}

const EVENT_MAP: Partial<Record<string, EventName>> = {
  auctionInit: 'auctionStart', auctionEnd: 'auctionEnd', bidRequested: 'bidderRequest',
  bidderDone: 'bidderDone', bidResponse: 'bidAccepted', bidAccepted: 'bidAccepted', bidRejected: 'bidRejected',
  bidWon: 'bidWon', adRenderSucceeded: 'renderSucceeded', adRenderFailed: 'renderFailed',
  bidViewable: 'bidViewable', billableEvent: 'bidBillable', setTargeting: 'adServerApplied',
  // noBid / bidTimeout / bidderError: bidderDone filtered by outcome.status (see SIDE-BY-SIDE.md).
};

export function installFacade(pb: Prebid, w: { pbjs: Record<string, unknown> & { que?: (() => void)[] } }) {
  // State the native API doesn't keep and the legacy API needs.
  const registry = new Map<string, LegacyAdUnit>();
  const history: AuctionResult[] = [];
  const won = new Set<string>();
  pb.on('bidWon', ({ bid }) => won.add(bid.adId));

  const allBids = (): PrebidBid[] => history.flatMap((r) => Object.values(r.bids).flat());

  const pbjs = {
    que: { push: (f: () => void) => f() },
    addAdUnits(units: LegacyAdUnit | LegacyAdUnit[]) { for (const u of ([] as LegacyAdUnit[]).concat(units)) registry.set(u.code, u); },
    removeAdUnit(code?: string | string[]) { if (code === undefined) registry.clear(); else for (const c of ([] as string[]).concat(code)) registry.delete(c); },

    requestBids(opts: { adUnits?: LegacyAdUnit[]; adUnitCodes?: string[]; timeout?: number; bidsBackHandler?: (bids: Ext, timedOut: boolean, auctionId: string) => void } = {}) {
      const units = opts.adUnits ?? [...registry.values()].filter((u) => !opts.adUnitCodes || opts.adUnitCodes.includes(u.code));
      return pb.auction({ imp: units.map(toImp) }, { timeout: opts.timeout }).then((r) => {
        history.push(r);
        const bids = Object.fromEntries(Object.entries(r.bids).map(([code, bs]) => [code, { bids: bs.map(legacyBid) }]));
        const timedOut = r.outcomes.some((o) => o.status === 'timeout');
        opts.bidsBackHandler?.(bids, timedOut, r.id);
        return { bids, timedOut, auctionId: r.id };
      });
    },

    setConfig(c: Ext) {
      const { ortb2, ...rest } = c;
      if (ortb2) pb.setRequestDefaults(ortb2 as never);
      // Remaining keys: configure() if the Deployment declared them page-overridable, else a
      // console warning naming the Known Difference. Deployment-level keys (priceGranularity,
      // consentManagement, userSync, currency, s2sConfig, …) are ignored with a warning.
      pb.configure(rest as never);
    },

    setTargetingForGPTAsync(codes?: string[]) {
      const last = history.at(-1);
      if (last) pb.adServer?.apply(last, { adUnits: codes });
    },
    getAdserverTargeting: () => Object.assign({}, ...history.map((r) => r.targeting)),
    getHighestCpmBids: (code?: string) =>
      history.flatMap((r) => Object.entries(r.winners).filter(([c, b]) => b && (!code || c === code) && !won.has(b.adId)).map(([, b]) => legacyBid(b!))),
    getBidResponses: () => Object.fromEntries(history.flatMap((r) => Object.entries(r.bids)).map(([c, bs]) => [c, { bids: bs.map(legacyBid) }])),
    getAllWinningBids: () => allBids().filter((b) => won.has(b.adId)).map(legacyBid),

    renderAd: (doc: Document, adId: string) => void pb.render(doc, adId),
    markWinningBidAsUsed: ({ adId }: { adId: string }) => pb.track(adId, 'won'),
    triggerBilling: ({ adId }: { adId: string }) => pb.track(adId, 'billable'),
    getUserIdsAsEids: () => pb.userIds(), // legacy is sync; async here -> Known Difference unless cached
    clearAllAuctions: () => { history.length = 0; pb.newPageView(); },

    onEvent(name: string, handler: (e: unknown) => void) {
      const native = EVENT_MAP[name];
      if (!native) return; // Known Difference, logged
      pb.on(native, (e: Events[typeof native]) => handler(legacyEvent(name, e)));
    },

    adServers: {
      gam: {
        buildVideoUrl({ adUnit }: { adUnit: LegacyAdUnit }) {
          return history.at(-1)?.adServer?.output[adUnit.code]?.['vastUrl'];
        },
      },
    },
  };

  const queued = w.pbjs.que ?? [];
  Object.assign(w.pbjs, pbjs);
  for (const f of queued) f();
}

/** Native bid -> the Prebid.js bid object pages read (cpm, adId, bidderCode, width, …). */
function legacyBid(b: PrebidBid) {
  return {
    adId: b.adId, requestId: b.impid, bidderCode: b.bidder, bidder: b.bidder, cpm: b.cpm, currency: b.currency,
    width: b.w, height: b.h, ad: b.adm, creativeId: b.crid, dealId: b.dealid, mediaType: b.mediaType,
    meta: b.meta, adserverTargeting: b.targeting, adUnitCode: b.impid, ttl: Math.max(0, (b.expiresAt - Date.now()) / 1000),
  };
}
function legacyEvent(_name: string, e: unknown) { return e; /* per-event reshaping, mechanical */ }
