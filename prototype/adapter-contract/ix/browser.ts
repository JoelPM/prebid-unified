// PROTOTYPE, throwaway. IX's Browser part, from Prebid.js modules/ixBidAdapter.js (2,028 lines).
// Core paths only (see FINDINGS.md for what's left out). The endpoint speaks IX's own OpenRTB
// dialect (siteID per imp, per-size floors in banner.format[].ext, ext.ixdiag) and prices in cents.
import type { AdapterBid, AdapterCode, AdapterImp, Bid, BidResponse, Ext, Imp, MediaType } from '../contract.ts';
import { siteIdOf, type IxParams } from './server.ts';

interface IxConfig { exchangeId?: string | number; firstPartyData?: Record<string, string> }

const SITE_FPD = ['id', 'name', 'domain', 'cat', 'sectioncat', 'pagecat', 'page', 'ref', 'search', 'mobile', 'privacypolicy', 'publisher', 'content', 'keywords', 'ext'];
const USER_FPD = ['id', 'buyeruid', 'yob', 'gender', 'keywords', 'customdata', 'geo', 'data', 'ext'];
const RTI: Record<string, string> = { 'liveramp.com': 'idl', 'netid.de': 'NETID', 'neustar.biz': 'fabrickId', 'zeotap.com': 'zeotapIdPlus', 'uidapi.com': 'UID2', 'adserver.org': 'TDID' };
const TTL: Record<MediaType, number> = { banner: 300, video: 3600, native: 3600, audio: 3600 };
const CENTS_PER_UNIT: Record<string, number> = { JPY: 1 }; // everything else: price is in cents

const hasExchangeId = (c: IxConfig) => c.exchangeId !== undefined && String(c.exchangeId).trim() !== '' && isFinite(Number(c.exchangeId));

export const ixBrowser: AdapterCode<IxParams, IxConfig> = {
  checkParams({ params }, ctx) {
    // Config-dependent: exchangeId waives siteId. (The reason checkParams now gets ctx.)
    if (!siteIdOf(params) && !hasExchangeId(ctx.config as IxConfig)) return 'either siteId or config.exchangeId is required';
    if ((params.bidFloor === undefined) !== (params.bidFloorCur === undefined)) return 'bidFloor and bidFloorCur go together';
    return undefined;
  },

  buildRequests({ request, imps, storage }, ctx) {
    const cfg = ctx.config as IxConfig;
    const site = (request.site ?? {}) as Ext & { page?: string };
    const user = (request.user ?? {}) as Ext & { eids?: { source: string; uids?: Ext[] }[]; consent?: string; ext?: Ext };
    const regs = (request.regs ?? {}) as Ext & { gdpr?: number; us_privacy?: string; gpp?: string; gpp_sid?: number[]; coppa?: number; ext?: Ext };
    const device = (request.device ?? {}) as Ext;
    const source = (request.source ?? {}) as Ext & { tid?: string; schain?: unknown; ext?: { schain?: unknown } };

    const eids = (user.eids ?? []).filter(e => e.uids?.length).slice(0, 50).map(e =>
      RTI[e.source] ? { ...e, uids: [{ ...e.uids![0], ext: { rtiPartner: RTI[e.source] } }, ...e.uids!.slice(1)] } : e);

    const diag: Ext = {
      ls: storage !== undefined,
      ...(request.tmax ? { tmax: request.tmax } : {}),
      imps: imps.length,
      mfu: imps.filter(i => ['banner', 'video', 'native'].filter(t => (i.imp as Ext)[t]).length > 1).length,
      bu: imps.filter(i => i.imp.banner).length,
      nu: imps.filter(i => i.imp.native).length,
      ou: imps.filter(i => isOutstream(i.imp)).length,
      iu: imps.filter(i => i.imp.video && !isOutstream(i.imp)).length,
      allu: imps.length,
      ren: false,
      version: ctx.prebidVersion,
      url: site.page?.split('?')[0],
      eidLength: user.eids?.length ?? 0,
      ...(request.site || request.user ? { fpd: true } : {}),
    };
    const last = imps[imps.length - 1];
    if (last.params.tagId || last.adUnitCode) Object.assign(diag, { tagid: last.params.tagId, adunitcode: last.adUnitCode });

    const r: Ext = {
      id: request.id,
      site: { ...pick(site, SITE_FPD), page: withFpdParams(site.page, cfg.firstPartyData) },
      // ext.features would list requested toggles with their stored state; Prebid.js requests none today.
      ext: { source: 'prebid', ixdiag: diag },
      imp: imps.map(i => toIxImp(i, cfg)),
      at: 1,
      source: { tid: source.tid, ...(source.schain ?? source.ext?.schain ? { ext: { schain: source.schain ?? source.ext?.schain } } : {}) },
      user: dropEmpty({
        ...pick(user, USER_FPD),
        ...(eids.length ? { eids } : {}),
        ...(user.consent !== undefined ? { ext: { ...(user.ext ?? {}), consent: user.consent } } : {}),
      }),
      regs: dropEmpty({
        ext: dropEmpty({ ...(regs.gdpr !== undefined ? { gdpr: regs.gdpr } : {}), ...(regs.us_privacy ? { us_privacy: regs.us_privacy } : {}), ...(regs.ext?.dsa ? { dsa: regs.ext.dsa } : {}) }),
        ...(regs.gpp ? { gpp: regs.gpp, gpp_sid: regs.gpp_sid } : {}),
        ...(regs.coppa === 1 ? { coppa: 1 } : {}),
      }),
      device: dropEmpty({ w: device.w, h: device.h, sua: device.sua, ip: device.ip, ipv6: device.ipv6, geo: device.geo }), // was window.screen + ortb2.device
    };

    const s = siteIdOf(imps[0].params);
    const q = [s ? `s=${encodeURIComponent(s)}` : '', hasExchangeId(cfg) ? `p=${encodeURIComponent(String(cfg.exchangeId))}` : ''].filter(Boolean).join('&');
    return {
      requests: [{
        method: 'POST',
        url: `${ctx.endpoint}?${q}`, // query from params/config, host fixed: allowed by ADR 0005
        headers: { 'Content-Type': 'text/plain' }, // a CORS "simple" request: no preflight
        body: r,
        impIds: imps.map(i => i.imp.id),
      }],
    };
  },

  interpretResponse({ body, request }, ctx) {
    const res = body as BidResponse & { ext?: { features?: Ext; videoplayerurl?: string } };
    const cur = res.cur || 'USD';
    const divisor = CENTS_PER_UNIT[cur] ?? 100;
    const bids: AdapterBid[] = [];
    for (const sb of res.seatbid ?? []) for (const raw of sb.bid ?? []) {
      const ext = (raw.ext ?? {}) as { vasturl?: string; dealid?: string; dspid?: number; advbrandid?: number; advbrand?: string; dsa?: unknown; ibv?: unknown };
      const imp = request.imp.find(i => i.id === raw.impid);
      let parsedNative: unknown;
      if (typeof raw.adm === 'string' && raw.adm.startsWith('{') && raw.adm.endsWith('}')) { try { parsedNative = (JSON.parse(raw.adm) as Ext).native; } catch {} }
      const mediaType: MediaType = ext.vasturl || raw.mtype === 2 ? 'video' : parsedNative ? 'native' : 'banner';
      const bid: Bid = {
        ...raw,
        price: raw.price / divisor, // cents -> currency units
        exp: Number.isInteger(raw.exp) && raw.exp ? raw.exp : TTL[mediaType],
        crid: raw.crid ?? '-',
        ...(raw.dealid || ext.dealid ? { dealid: raw.dealid || ext.dealid } : {}),
        ...(mediaType === 'video' ? { w: imp?.video?.w, h: imp?.video?.h, ...(ext.vasturl ? { nurl: ext.vasturl, adm: undefined } : {}) } : {}),
        ...(mediaType === 'native' ? { adm: JSON.stringify(parsedNative), w: raw.w || 1, h: raw.h || 1 } : {}),
      };
      bids.push({
        bid, mediaType,
        meta: { networkId: ext.dspid, brandId: ext.advbrandid, brandName: ext.advbrand, ...(raw.adomain?.length ? { advertiserDomains: raw.adomain } : {}), ...(ext.dsa ? { dsa: ext.dsa } : {}) },
        // IX's outstream renderer; Prebid.js only uses it when the ad unit has no renderer of its
        // own, which isn't OpenRTB, so this port always offers it.
        ...(mediaType === 'video' && imp && isOutstream(imp) && res.ext?.videoplayerurl ? { renderer: { url: res.ext.videoplayerurl } } : {}),
      });
    }
    // Feature toggles: response ext.features -> localStorage for an hour (was storage.setDataInLocalStorage).
    const storageWrites = res.ext?.features
      ? { localStorage: { ix_features: JSON.stringify({ expiry: ctx.now() + 3_600_000, features: res.ext.features }) } }
      : undefined;
    return { bids, currency: cur, ...(storageWrites ? { storageWrites } : {}) };
  },
};

function toIxImp({ imp, params, floors }: AdapterImp<IxParams>, cfg: IxConfig): Ext {
  const i = imp as Imp;
  const iext = (i.ext ?? {}) as Ext & { gpid?: string; tid?: string; data?: Ext & { adserver?: { adslot?: string } } };
  const formats = ['banner', 'video', 'native'].filter(t => (i as Ext)[t]) as MediaType[];
  const mediaSiteId = formats.length === 1 ? (params as Ext & Record<string, { siteId?: unknown }>)[formats[0]]?.siteId : undefined;
  const floorFor = (mediaType: MediaType, w?: number, h?: number) =>
    floors?.find(f => f.mediaType === mediaType && (f.w === undefined || (f.w === w && f.h === h)));
  // Floor priority (Prebid.js): floors module, else params.bidFloor; source flag p / x.
  const moduleFloor = (t: MediaType, w?: number, h?: number) => floorFor(t, w, h) ?? (i.bidfloor ? { floor: i.bidfloor, currency: i.bidfloorcur ?? 'USD' } : undefined);
  const paramFloor = params.bidFloor !== undefined ? { floor: params.bidFloor, currency: params.bidFloorCur! } : undefined;
  const pickFloor = (t: MediaType, w?: number, h?: number) => { const m = moduleFloor(t, w, h); return m ? { ...m, fl: 'p' } : paramFloor ? { ...paramFloor, fl: 'x' } : undefined; };

  const out: Ext = { id: i.id };
  let impFloor: { floor: number; currency: string; fl: string } | undefined;
  if (i.banner) {
    const fmts = (i.banner.format ?? []).map(f => { const fl = pickFloor('banner', f.w, f.h); return { w: f.w, h: f.h, ...(fl ? { ext: { bidfloor: fl.floor } } : {}) }; });
    out.banner = { topframe: (i.banner as Ext).topframe ?? 1, format: fmts, ...((i.banner as Ext).pos !== undefined ? { pos: (i.banner as Ext).pos } : {}) };
    impFloor = pickFloor('banner', i.banner.format?.[0]?.w, i.banner.format?.[0]?.h);
  }
  if (i.video) {
    const fl = pickFloor('video', i.video.w, i.video.h);
    out.video = { ...i.video, ...params.video, ...(fl ? { ext: { bidfloor: fl.floor, fl: fl.fl } } : {}) };
    if (fl && (!impFloor || fl.floor < impFloor.floor)) impFloor = fl; // multi-format: lowest floor wins
  }
  if (i.native) {
    const req = JSON.parse(i.native.request ?? '{}');
    const fl = pickFloor('native');
    out.native = { request: JSON.stringify({ ...req, eventtrackers: [{ event: 1, methods: [1, 2] }], privacy: 1 }), ver: '1.2', ...(fl ? { ext: { bidfloor: fl.floor, fl: fl.fl } } : {}) };
    if (fl && (!impFloor || fl.floor < impFloor.floor)) impFloor = fl;
  }
  if (impFloor) { out.bidfloor = impFloor.floor; out.bidfloorcur = impFloor.currency; }
  const sid = params.id ?? params.sid;
  out.ext = dropEmpty({
    siteID: String(mediaSiteId ?? siteIdOf(params) ?? ''),
    ...(sid !== undefined ? { sid: String(sid) } : {}),
    ...(hasExchangeId(cfg) && params.externalId ? { externalID: params.externalId } : {}),
    dfp_ad_unit_code: iext.data?.adserver?.adslot, gpid: iext.gpid, tid: iext.tid,
    ...(iext.data ? { data: iext.data } : {}),
    ...(impFloor ? { fl: impFloor.fl } : {}),
  });
  return out;
}

const isOutstream = (imp: { video?: { plcmt?: unknown; placement?: unknown } }) => !!imp.video && (imp.video.plcmt === 4 || imp.video.placement === 3 || imp.video.placement === 5);

function withFpdParams(page: string | undefined, fpd?: Record<string, string>): string | undefined {
  if (!page || !fpd) return page;
  try { const u = new URL(page); for (const [k, v] of Object.entries(fpd)) if (!u.searchParams.has(k)) u.searchParams.append(k, v); return u.toString(); } catch { return page; }
}

function pick(o: Ext, keys: string[]): Ext { return Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k))); }
function dropEmpty<T extends Ext>(o: T): T | undefined {
  const r = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)));
  return (Object.keys(r).length ? r : undefined) as T | undefined;
}
