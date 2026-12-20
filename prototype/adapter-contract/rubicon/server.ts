// PROTOTYPE, throwaway. Magnite's Server part, from PBS-Go adapters/rubicon/rubicon.go (~1,125
// lines). XAPI is OpenRTB 2.5-shaped with `rp` extensions: one request per imp (per media type
// with bidonmultiformat), FPD flattened into `rp.target` string arrays, 2.6 fields moved back
// into ext, HTTP basic auth from Operator config.
import type { AdapterBid, AdapterCode, AdapterError, AdapterImp, Bid, BidRequest, Ext, Imp, MediaType, OutgoingRequest } from '../contract.ts';
import type { RubiconConfig } from './manifest.ts';

export interface RubiconParams {
  accountId: number | string; siteId: number | string; zoneId: number | string;
  inventory?: Ext; visitor?: Ext; keywords?: string[]; bidonmultiformat?: boolean;
  video?: { skip?: number; skipdelay?: number; size_id?: number; playerWidth?: number | string; playerHeight?: number | string; language?: string };
  debug?: { cpmoverride?: number };
  // Prebid.js-only
  floor?: number | string; position?: string; latLong?: [number, number]; userId?: string; sizes?: number[]; referrer?: string;
}

const BADV_LIMIT = 50;
const MEDIA: MediaType[] = ['banner', 'video', 'native', 'audio'];

export const rubiconServer: AdapterCode<RubiconParams, RubiconConfig> = {
  buildRequests({ request, imps, maxBids }, ctx) {
    const requests: OutgoingRequest[] = [];
    const errors: AdapterError[] = [];
    const xapi = ctx.config.xapi;
    const url = xapi?.tracker ? `${ctx.endpoint}${ctx.endpoint.includes('?') ? '&' : '?'}tk_xint=${encodeURIComponent(xapi.tracker)}` : ctx.endpoint;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json', 'User-Agent': 'prebid-server/1.0',
      ...(xapi ? { Authorization: `Basic ${btoa(`${xapi.username}:${xapi.password}`)}` } : {}),
    };

    for (const ai of imps) {
      // bidonmultiformat: one request per media type (PBS-Go splitMultiFormatImp).
      const variants = ai.params.bidonmultiformat ? MEDIA.filter(m => ai.imp[m]).map(m => only(ai.imp as Imp, m)) : [ai.imp as Imp];
      for (const imp of variants) {
        const r = buildOne(request as BidRequest, { ...ai, imp }, maxBids, ctx.config, ctx.prebidVersion);
        if ('error' in r) { errors.push({ kind: 'bad-input', message: r.error, impId: imp.id }); continue; }
        requests.push({ method: 'POST', url, headers, body: r.body, impIds: [imp.id] });
      }
    }
    return { requests, errors };
  },

  interpretResponse({ body, sent, imps }) {
    const res = body as { bidid?: string; cur?: string; seatbid?: { buyer?: string; seat?: string; bid?: (Bid & { adm_native?: unknown })[] }[] };
    const sentImp = (sent.body as BidRequest).imp[0];
    const mediaType: MediaType = isVideo(sentImp) ? 'video' : sentImp.banner ? 'banner' : 'native';
    const params = imps?.find(i => i.imp.id === sentImp.id)?.params as RubiconParams | undefined;

    const bids: AdapterBid[] = [];
    for (const sb of res.seatbid ?? []) {
      const buyer = /^-?\d+$/.test(sb.buyer ?? '') ? Number(sb.buyer) : 0;
      for (const raw of sb.bid ?? []) {
        const bid: Bid = { ...raw };
        const ext = withMeta(raw.ext, buyer, sb.seat ?? '');
        if (ext) bid.ext = ext;
        const override = params?.debug?.cpmoverride;
        if (override && override > 0) bid.price = override;
        if (!bid.price) continue;                         // PBS-Go drops zero-price bids
        if (bid.id === '0' && res.bidid) bid.id = res.bidid; // XAPI returns one bid per response
        if (!bid.adm && raw.adm_native !== undefined) bid.adm = JSON.stringify(raw.adm_native);
        delete (bid as Ext).adm_native;
        bids.push({ bid, mediaType });
      }
    }
    return { bids, currency: res.cur || undefined };
  },
};

function buildOne(request: BidRequest, { imp, params }: AdapterImp<RubiconParams>, maxBids: number | undefined, config: RubiconConfig, version: string):
  { body: Ext } | { error: string } {
  const p = params;
  const siteId = toInt(p.siteId), zoneId = toInt(p.zoneId), accountId = toInt(p.accountId);
  if (siteId === undefined || zoneId === undefined || accountId === undefined) return { error: 'accountId, siteId and zoneId must be integers' };

  const impExtIn = (imp.ext ?? {}) as Ext & { rp?: { target?: Ext }; data?: Ext & { pbadslot?: string; adserver?: { name?: string; adslot?: string } }; gpid?: string; skadn?: unknown; tid?: string };

  // ---- imp.ext.rp.target
  const target: Ext = { ...(impExtIn.rp?.target ?? {}) };
  fpd(p.inventory, target);
  const site = request.site as (Ext & { page?: string; ext?: Ext; content?: { data?: SegData[] } }) | undefined;
  const app = request.app as (Ext & { ext?: Ext }) | undefined;
  if (site) { fpd(site.ext?.data as Ext | undefined, target); if (site.page) target.page = [site.page]; }
  else fpd(app?.ext?.data as Ext | undefined, target);
  fpd(impExtIn.data, target);
  if (impExtIn.data?.pbadslot) target.pbadslot = impExtIn.data.pbadslot;
  else if (impExtIn.data?.adserver?.name === 'gam' && impExtIn.data.adserver.adslot) target.dfp_ad_unit_code = impExtIn.data.adserver.adslot;
  if (p.keywords?.length) target.keywords = p.keywords;
  target.pbs_login = config.xapi?.username ?? '';
  target.pbs_version = version;
  target.pbs_url = config.externalUrl ?? '';

  const out: Imp = {
    ...imp,
    secure: 1,
    ext: dropUndef({
      rp: { zone_id: zoneId, target, track: { mint: '', mint_version: '' } },
      gpid: impExtIn.gpid || undefined, skadn: impExtIn.skadn, tid: impExtIn.tid || undefined, maxbids: maxBids,
    }),
  } as Imp;
  if (out.bidfloor && out.bidfloorcur) out.bidfloorcur = 'USD'; // Core already converted (floorCurrency)

  // ---- media
  if (isVideo(imp)) {
    const rwdd = imp.rwdd === 1;
    out.video = { ...imp.video, ext: dropUndef({ skip: p.video?.skip || undefined, skipdelay: p.video?.skipdelay || undefined, videotype: rwdd ? 'rewarded' : undefined, rp: dropUndef({ size_id: p.video?.size_id || undefined }) }) };
    if (rwdd) delete out.rwdd;
    delete out.banner; delete out.native;
  } else if (imp.banner) {
    const b = imp.banner;
    if (!b.format?.length && (b.w === undefined || (b.w === 0 && b.h === undefined) || !b.h)) return { error: 'rubicon imps must have at least one imp.format element' };
    out.banner = { ...b, ext: { rp: { mime: 'text/html' } } };
    delete out.video; delete out.native;
  } else {
    const n = imp.native!;
    if (n.ver !== '1.0' && n.ver !== '1.1') {
      let req: Ext;
      try { req = JSON.parse(n.request ?? ''); } catch (e) { return { error: (e as Error).message }; }
      if (!Array.isArray(req.eventtrackers)) return { error: 'Eventtrackers are not present or not of array type' };
      if (req.context != null && typeof req.context !== 'number') return { error: 'Context is not of int type' };
      if (typeof req.plcmttype !== 'number') return { error: 'Plcmttype is not present or not of int type' };
      out.native = { ...n, request_native: req } as Imp['native'];
    }
    delete out.video;
  }

  // ---- request-level
  const body: Ext = { ...request, imp: [out] };
  delete body.cur; delete body.ext;
  const pubExt = { ext: { rp: { account_id: accountId } } };
  if (site) {
    const iab = segments(site.content?.data, [1, 2, 5, 6]);
    body.site = { ...site, ext: { rp: dropUndef({ site_id: siteId, target: iab.length ? { iab } : undefined }) }, publisher: pubExt };
  } else if (app) {
    body.app = { ...app, ext: { rp: { site_id: siteId } }, publisher: pubExt };
  }
  const user = request.user as (Ext & { ext?: Ext & { data?: Ext; rp?: { target?: Ext } }; eids?: unknown[]; consent?: string; data?: SegData[] }) | undefined;
  if (user) {
    const utarget: Ext = { ...(user.ext?.rp?.target ?? {}) };
    fpd(p.visitor, utarget);
    fpd(user.ext?.data, utarget);
    const iab = segments(user.data, [4]);
    if (iab.length) utarget.iab = iab;
    const { geo: _g, yob: _y, gender: _ge, eids: _e, consent: _c, ext: _x, ...rest } = user;
    body.user = { ...rest, ext: dropUndef({ eids: user.eids?.length ? user.eids : undefined, rp: { target: utarget }, consent: user.consent || undefined }) };
  }
  if (request.device) body.device = { ...request.device, ext: { rp: { pixelratio: (request.device as Ext).pxratio ?? 0 } } };
  const source = request.source as (Ext & { schain?: unknown; ext?: Ext }) | undefined;
  if (source?.schain) { const { schain, ...s } = source; body.source = { ...s, ext: { ...(source.ext ?? {}), schain } }; }
  const regs = request.regs as (Ext & { gdpr?: number; us_privacy?: string; ext?: Ext }) | undefined;
  if (regs && (regs.gdpr !== undefined || regs.us_privacy)) {
    const { gdpr, us_privacy, ...r } = regs;
    body.regs = { ...r, ext: dropUndef({ ...(regs.ext ?? {}), gdpr, us_privacy: us_privacy || undefined }) };
  }
  const badv = (request as Ext).badv as string[] | undefined;
  if (badv && badv.length > BADV_LIMIT) body.badv = badv.slice(0, BADV_LIMIT);
  return { body };
}

type SegData = { ext?: { segtax?: unknown }; segment?: { id?: string }[] };
function segments(data: SegData[] | undefined, taxes: number[]): string[] {
  return (data ?? []).filter(d => typeof d.ext?.segtax === 'number' && Number.isInteger(d.ext.segtax) && taxes.includes(d.ext.segtax as number))
    .flatMap(d => (d.segment ?? []).map(s => s.id ?? ''));
}

/** PBS-Go populateFirstPartyDataAttributes: scalars become one-element string arrays. */
function fpd(src: Ext | undefined, target: Ext) {
  for (const [k, v] of Object.entries(src ?? {})) {
    if (typeof v === 'string') target[k] = [v];
    else if (typeof v === 'number') { if (Number.isInteger(v)) target[k] = [String(v)]; }
    else if (typeof v === 'boolean') target[k] = [String(v)];
    else if (Array.isArray(v)) {
      // Go: an empty array passes both checks and ends as a nil slice, i.e. JSON null.
      if (v.length === 0) target[k] = null;
      else if (v.every(x => typeof x === 'string')) target[k] = v;
      else if (v.every(x => typeof x === 'boolean')) target[k] = v.map(String);
    }
  }
}

function withMeta(ext: Ext | undefined, buyer: number, seat: string): Ext | undefined {
  if (buyer <= 0 && !seat) return undefined;
  const e = (ext ?? {}) as { prebid?: Ext & { meta?: Ext }; bidder?: unknown };
  const meta = dropUndef({ ...(e.prebid?.meta ?? {}), networkId: buyer > 0 ? buyer : undefined, seat: seat || undefined });
  // PBS-Go re-marshals ext through {prebid, bidder}: any other top-level ext key is dropped.
  return dropUndef({ prebid: { ...(e.prebid ?? {}), meta }, bidder: e.bidder });
}

/** XAPI wants video when there's no banner, or the video is "fully populated". */
function isVideo(imp: Imp): boolean {
  const v = imp.video as (Imp['video'] & { maxduration?: number; linearity?: number }) | undefined;
  if (!v) return false;
  return !imp.banner || (!!v.mimes && !!v.protocols && !!v.maxduration && !!v.linearity);
}

function only(imp: Imp, m: MediaType): Imp {
  const o = { ...imp } as Ext;
  for (const x of MEDIA) if (x !== m) delete o[x];
  return o as Imp;
}
function toInt(v: unknown): number | undefined { const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v; return typeof n === 'number' && Number.isInteger(n) ? n : undefined; }
function dropUndef<T extends Ext>(o: T): T { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T; }
