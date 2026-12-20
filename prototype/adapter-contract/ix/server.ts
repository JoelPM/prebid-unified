// PROTOTYPE, throwaway. IX's Server part, from PBS-Go adapters/ix/ix.go (467 lines).
// OpenRTB passthrough with params left in imp.ext.bidder, publisher.id from a unique siteId,
// ext.ixdiag diagnostics, a media-type ladder, and a native 1.2 -> 1.1 imptracker merge.
import type { AdapterBid, AdapterCode, AdapterError, Bid, BidResponse, Ext, Imp, MediaType } from '../contract.ts';
import type { IxPartConfig } from './manifest.ts';

export interface IxParams {
  siteId?: string | number; siteid?: string; siteID?: string; size?: number[]; sid?: string; id?: string | number;
  bidFloor?: number; bidFloorCur?: string; externalId?: string; tagId?: string; video?: Ext;
  banner?: { siteId?: string | number }; native?: { siteId?: string | number };
}

/** PBS-Go decodes JSON case-insensitively, so siteid / siteId / siteID are one field. */
export const siteIdOf = (p: IxParams) => { const v = p.siteId ?? p.siteid ?? p.siteID; return v === undefined || v === '' ? undefined : String(v); };

export const ixServer: AdapterCode<IxParams, {}, IxPartConfig> = {
  checkParams({ params }) { return siteIdOf(params) ? undefined : 'siteId is required'; },

  buildRequests({ request, imps, channel }, ctx) {
    const siteIds = new Set<string>();
    const outImps: Imp[] = imps.map(({ imp, params }) => {
      siteIds.add(siteIdOf(params)!);
      // Core stripped the params; IX's server reads them from imp.ext.bidder, so put them back.
      const ext: Ext = { ...imp.ext, bidder: params, ...(params.sid ? { sid: params.sid } : {}) };
      const out: Imp = { ...(imp as Imp), ext };
      if (imp.banner) {
        const b = { ...imp.banner } as Imp['banner'] & {};
        if (!b.format?.length && b.w !== undefined && b.h !== undefined) b.format = [{ w: b.w, h: b.h }];
        if (b.format?.length === 1) { b.w = b.format[0].w; b.h = b.format[0].h; }
        out.banner = b;
      }
      return out;
    });

    const diag: Ext = { ...((request.ext?.ixdiag as Ext) ?? {}) };
    const ids = [...siteIds].sort();
    if (ids.length > 1) diag.multipleSiteIds = ids.join(', ');
    if (channel?.version) diag.pbjsv = channel.version;
    diag.pbsv = ctx.prebidVersion.split('-')[0] || 'unknown';
    diag.pbsp = ctx.partConfig.pbsp;

    const withPub = (o: Ext | undefined) => o && { ...o, publisher: { ...((o.publisher as Ext) ?? {}), ...(ids.length === 1 ? { id: ids[0] } : {}) } };
    // PBS-Go's typed ExtRequest keeps only prebid, schain and ixdiag; prebid is rebuilt from channel.
    const ext: Ext = {
      ...(channel ? { prebid: { channel } } : {}),
      ...(request.ext?.schain ? { schain: request.ext.schain } : {}),
      ixdiag: diag,
    };
    return {
      requests: [{
        method: 'POST', url: ctx.endpoint,
        headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' },
        body: { ...request, imp: outImps, ...(request.site ? { site: withPub(request.site) } : {}), ...(request.app ? { app: withPub(request.app) } : {}), ext },
        impIds: outImps.map(i => i.id),
      }],
    };
  },

  interpretResponse({ body, request }) {
    const res = body as BidResponse;
    const impType = new Map<string, MediaType>();
    for (const imp of request.imp) {
      const t: MediaType | undefined = imp.banner ? 'banner' : imp.video ? 'video' : imp.native ? 'native' : (imp as Ext).audio ? 'audio' : undefined;
      if (t) impType.set(imp.id, t);
    }
    const bids: AdapterBid[] = [];
    const errors: AdapterError[] = [];
    for (const sb of res.seatbid ?? []) for (const raw of sb.bid ?? []) {
      const prebid = (raw.ext?.prebid ?? undefined) as { type?: MediaType; video?: { duration?: number; primary_category?: string } } | undefined;
      const mediaType = ({ 1: 'banner', 2: 'video', 3: 'audio', 4: 'native' } as Record<number, MediaType>)[raw.mtype ?? 0] ?? prebid?.type ?? impType.get(raw.impid);
      if (!mediaType) { errors.push({ kind: 'bad-response', message: `unmatched impression id: ${raw.impid}` }); continue; }
      let bid: Bid = raw;
      let video: AdapterBid['video'];
      if (mediaType === 'video' && prebid?.video) {
        video = { duration: prebid.video.duration ?? 0, primaryCategory: '' };
        if (!raw.cat?.length) bid = { ...bid, cat: [prebid.video.primary_category ?? ''] };
      }
      if (mediaType === 'native' && raw.adm) bid = { ...bid, adm: mergeNativeImpTrackers(raw.adm) };
      bids.push({ bid, mediaType, ...(video ? { video } : {}) });
    }
    // protectedAudienceAuctionConfigs (PAAPI) are ignored: the contract has no PAAPI output.
    return { bids, currency: res.cur || undefined, errors };
  },
};

// --- native 1.2 -> 1.1: fold impression image eventtrackers into imptrackers (PBS-Go) ----------
// Re-serialized in PBS-Go's struct order without HTML escaping, so the adm string is byte-equal.
type J = Record<string, unknown>;
const ORDER: Record<string, string[]> = {
  response: ['ver', 'assets', 'assetsurl', 'dcourl', 'link', 'imptrackers', 'jstracker', 'eventtrackers', 'privacy', 'ext'],
  asset: ['id', 'required', 'title', 'img', 'video', 'data', 'link', 'ext'],
  title: ['text', 'len', 'ext'], img: ['type', 'url', 'w', 'h', 'ext'], video: ['vasttag', 'ext'],
  data: ['type', 'len', 'value', 'ext'], link: ['url', 'clicktrackers', 'fallback', 'ext'],
  eventtracker: ['event', 'method', 'url', 'customdata', 'ext'],
};
function ordered(o: J, kind: string): J {
  const out: J = {};
  for (const k of ORDER[kind]) {
    const v = o[k];
    if (v === undefined || v === null || v === '' || v === 0 || (Array.isArray(v) && !v.length && kind !== 'response')) continue; // omitempty
    if (kind === 'response' && k === 'assets') out[k] = (v as J[]).map(a => ordered(a, 'asset'));
    else if (kind === 'response' && k === 'eventtrackers') out[k] = (v as J[]).map(e => ordered(e, 'eventtracker'));
    else if (kind === 'response' && k === 'link') out[k] = ordered(v as J, 'link');
    else if (kind === 'asset' && ['title', 'img', 'video', 'data', 'link'].includes(k)) out[k] = ordered(v as J, k);
    else out[k] = v;
  }
  return out;
}
function mergeNativeImpTrackers(adm: string): string {
  let parsed: J;
  try { parsed = JSON.parse(adm); } catch { return adm; }
  if (!parsed || typeof parsed !== 'object') return adm;
  const wrapped = typeof parsed.native === 'object' && parsed.native !== null;
  const native = (wrapped ? parsed.native : parsed) as J;
  const ets = (native.eventtrackers as J[] | undefined) ?? [];
  if (!ets.length) return adm;
  const pixels = new Set<string>((native.imptrackers as string[] | undefined) ?? []);
  for (const e of ets) if (e.event === 1 && e.method === 1) pixels.add(e.url as string);
  const merged = ordered({ ...native, imptrackers: [...pixels].sort() }, 'response');
  return JSON.stringify(wrapped ? { native: merged } : merged);
}
