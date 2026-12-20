// PROTOTYPE, throwaway. Kargo's Browser part, from Prebid.js modules/kargoBidAdapter.js (530 lines).
// The request is Kargo's proprietary "Kraken" JSON, built here from OpenRTB instead of from
// Prebid.js's bidRequest/bidderRequest. Everything it used to read from window, document,
// cookies, localStorage, module-level variables or the auction object now arrives as input.
import type { AdapterCode, AdapterImp, Bid, DeviceStorageRead, Ext, Imp, MediaType } from '../contract.ts';
import type { KargoParams } from './server.ts';

interface Crb { syncIds?: Ext; tdID?: string; lexId?: string; clientId?: string; optOut?: boolean }
interface KrakenBid {
  cpm: number | string; width?: number; height?: number; adm?: string; admUrl?: string; creativeID?: string;
  targetingCustom?: string; currency?: string; mediaType?: string; metadata?: { landingPageDomain?: string[] };
}

const SYNC = 'https://crb.kargo.com/api/v1/initsyncrnd/{UUID}?seed={SEED}&gdpr={GDPR}&gdpr_consent={GDPR_CONSENT}&us_privacy={US_PRIVACY}&gpp={GPP_STRING}&gpp_sid={GPP_SID}';

export const kargoBrowser: AdapterCode<KargoParams> = {
  buildRequests({ request, imps, storage, page }, ctx) {
    const crb = readCrb(storage);
    const regs = (request.regs ?? {}) as Ext & { gdpr?: number; us_privacy?: string; gpp?: string; gpp_sid?: number[]; ext?: Ext };
    const user = (request.user ?? {}) as Ext & { consent?: string; eids?: unknown[]; data?: unknown[]; ext?: Ext };
    const device = (request.device ?? {}) as Ext & { w?: number; h?: number; sua?: Ext };
    const site = (request.site ?? {}) as Ext & { page?: string; cat?: string[] };
    const source = (request.source ?? {}) as Ext & { tid?: string; schain?: { nodes?: unknown[] }; ext?: { schain?: { nodes?: unknown[] } } };
    const usp = regs.us_privacy ?? (regs.ext?.us_privacy as string | undefined);
    const schain = source.schain ?? source.ext?.schain;
    const pageStore = {
      id: storage?.localStorage.pageViewId,
      timestamp: storage?.localStorage.pageViewTimestamp ? Number(storage.localStorage.pageViewTimestamp) : undefined,
      url: storage?.localStorage.pageViewUrl,
    };
    const { imp: _imps, ...ortb2 } = request as Ext;

    const kraken: Ext = {
      pbv: ctx.prebidVersion,
      aid: source.tid ?? request.id,
      sid: page?.viewId,                                   // was: a UUID kept in a module variable
      url: site.page,
      timeout: (request as Ext).tmax,
      ts: ctx.now(),
      device: { size: [device.w, device.h], ...(device.sua ? { sua: cleanSua(device.sua) } : {}) }, // was: window.screen
      imp: imps.map(krakenImp),
      user: {
        crbIDs: crb.syncIds ?? {},
        ...(crb.tdID ? { tdID: crb.tdID } : {}),
        ...(usp ? { usp } : {}),
        ...(regs.gdpr !== undefined ? { gdpr: { consent: user.consent ?? '', applies: regs.gdpr === 1 } } : {}),
        ...(crb.lexId != null ? { kargoID: crb.lexId } : {}),
        ...(crb.clientId != null ? { clientID: crb.clientId } : {}),
        ...(crb.optOut != null ? { optOut: crb.optOut } : {}),
        ...(user.eids ? { sharedIDEids: user.eids } : {}),
        ...(regs.gpp ? { gpp: { gppString: regs.gpp, applicableSections: regs.gpp_sid } } : {}),
        data: user.data ?? [],
      },
      ext: { ortb2: stripEids(ortb2) },                    // was: bidderRequest.ortb2 + refererInfo
      ...(site.cat ? { site: { cat: site.cat } } : {}),
      ...(schain?.nodes ? { schain } : {}),
      requestCount: page?.bidderRequestCount ?? 0,         // was: a counter keyed on window.location.pathname
      ...(request.cur?.[0] && request.cur[0] !== 'USD' ? { cur: request.cur[0] } : {}),
      ...(storage?.cookies.krg_crb != null ? { rawCRB: storage.cookies.krg_crb } : {}),
      ...(storage?.localStorage.krg_crb != null ? { rawCRBLocalStorage: storage.localStorage.krg_crb } : {}),
      ...(imps[0].params.socialCanvas ? { socan: imps[0].params.socialCanvas } : {}),
      ...(Object.values(pageStore).some(v => v !== undefined) ? { page: dropUndefined(pageStore) } : {}),
    };
    return { requests: [{ method: 'POST', url: ctx.endpoint, body: kraken, impIds: imps.map(i => i.imp.id) }] };
  },

  interpretResponse({ body, request }) {
    if (!body || typeof body !== 'object') return { bids: [] };
    const entries = Object.entries(body as Record<string, KrakenBid>);
    const bids = entries.map(([impid, k]) => {
      const mediaType: MediaType = k.mediaType === 'video' ? 'video' : 'banner';
      const bid: Bid = {
        id: `${request.id}-${impid}`, impid, price: Number(k.cpm), w: k.width, h: k.height,
        crid: k.creativeID, mtype: mediaType === 'video' ? 2 : 1,
        ...(k.targetingCustom ? { dealid: k.targetingCustom } : {}),
        ...(k.metadata?.landingPageDomain ? { adomain: k.metadata.landingPageDomain } : {}),
        // OpenRTB carries a VAST URL as nurl with no adm; Browser Core maps that to vastUrl.
        ...(mediaType === 'video' && k.admUrl ? { nurl: k.admUrl } : { adm: k.adm }),
      };
      return { bid, mediaType, meta: k.metadata?.landingPageDomain ? { clickUrl: k.metadata.landingPageDomain[0] } : undefined };
    });
    // Kraken prices each bid in its own currency; the contract has one per response.
    return { bids, currency: entries[0]?.[1].currency ?? request.cur?.[0] ?? 'USD' };
  },

  onEvent(event, ctx) {
    if (event.type !== 'timeout') return [];
    return [{ method: 'GET', url: `https://krk2.kargo.com/api/v1/event/timeout?aid=${encodeURIComponent(event.auctionId)}&ato=${event.timeoutMs}`, impIds: event.impIds }];
  },

  userSyncs({ storage, consent }, ctx) {
    const clientId = readCrb(storage).clientId;
    if (!clientId) return [];
    if (consent.usp?.length === 4 && consent.usp[0] === '1' && consent.usp[2] === 'Y') return [];
    return [{
      type: 'iframe',
      url: SYNC.replace('{UUID}', clientId).replace('{SEED}', ctx.uuid())
        .replace('{GDPR}', consent.gdprApplies ? '1' : '0').replace('{GDPR_CONSENT}', consent.tcf ?? '')
        .replace('{US_PRIVACY}', consent.usp ?? '').replace('{GPP_STRING}', consent.gpp ?? '')
        .replace('{GPP_SID}', (consent.gppSid ?? []).join(',')),
    }];
  },
};

function krakenImp({ imp, params, adUnitCode, history }: AdapterImp<KargoParams>): Ext {
  const i = imp as Imp;
  const ext = (i.ext ?? {}) as Ext & { tid?: string; gpid?: string };
  return dropUndefined({
    id: i.id, tid: ext.tid, pid: params.placementId ?? params.adSlotID, code: adUnitCode,
    bidRequestCount: history?.adUnitRequests || undefined,
    bidderRequestCount: history?.bidderRequests || undefined,
    bidderWinCount: history?.bidderWins || undefined,
    fpd: ext.gpid ? { gpid: ext.gpid } : undefined,
    ext: i.ext ? { ortb2Imp: { ext: i.ext } } : undefined,
    // Kraken wants Prebid.js mediaTypes, not OpenRTB objects: rebuild the shape it knows.
    banner: i.banner ? { sizes: (i.banner.format ?? []).map(f => [f.w, f.h]) } : undefined,
    video: i.video ? { ...i.video, playerSize: [[i.video.w, i.video.h]] } : undefined,
    native: i.native ? { ortb: JSON.parse(i.native.request ?? '{}') } : undefined,
    floor: i.bidfloor && (i.bidfloorcur ?? 'USD') === 'USD' ? i.bidfloor : undefined,
  });
}

function readCrb(storage?: DeviceStorageRead): Crb {
  try { const v = JSON.parse(atob(storage?.localStorage.krg_crb ?? '')); if (v && Object.keys(v).length) return v; } catch {}
  try { const c = JSON.parse(storage?.cookies.krg_crb ?? ''); if (c?.v) return JSON.parse(atob(c.v)); } catch {}
  return {};
}

function cleanSua(sua: Ext): Ext {
  const out: Ext = {};
  for (const k of ['browsers', 'mobile', 'model', 'source', 'platform']) {
    const v = sua[k];
    if (!v || (typeof v === 'string' && !v.trim()) || ((k === 'mobile' || k === 'source') && (v as number) < 1)) continue;
    out[k] = v;
  }
  return out;
}

function stripEids(ortb2: Ext): Ext {
  const c = structuredClone(ortb2) as Ext & { user?: { ext?: Ext } };
  if (c.user?.ext) delete c.user.ext.eids;
  return c;
}

function dropUndefined<T extends Ext>(o: T): T { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T; }
