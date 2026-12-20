// PROTOTYPE, throwaway. Smaato ported once, from Prebid.js modules/smaatoBidAdapter.js (413 lines)
// and PBS-Go adapters/smaato (smaato.go + banner.go + native.go, ~660 lines).
// Stresses: one request per imp per media type, bid type and TTL from response headers, clock,
// markup rewriting, request-level rejection on malformed ext.
import type { AdapterBid, AdapterCode, AdapterError, BidRequest, BidResponse, Ext, Imp, MediaType, OutgoingRequest } from '../contract.ts';
import type { SmaatoPartConfig } from './manifest.ts';

export interface SmaatoParams { publisherId: string; adspaceId?: string; adbreakId?: string }

const MEDIA: MediaType[] = ['banner', 'video', 'native'];
const ADTYPE: Record<string, MediaType> = { Img: 'banner', Richmedia: 'banner', Video: 'video', Native: 'native' };
const MTYPE: Record<number, string> = { 1: 'Img', 2: 'Video', 4: 'Native' };

export const smaato: AdapterCode<SmaatoParams, {}, SmaatoPartConfig> = {
  checkParams({ params }) {
    // adbreakId meant "ad pod" on PBS's /openrtb2/video entry point, which Prebid Unified drops.
    return params.adspaceId ? undefined : 'adspaceId is required (ad pods via adbreakId are not supported)';
  },

  buildRequests({ request, imps }, ctx) {
    // Request-level preparation: malformed input rejects the whole bidder, like PBS-Go.
    const common = prepareCommon(request, ctx.partConfig.client.replace('{{version}}', ctx.prebidVersion));
    if ('error' in common) return { requests: [], errors: [common.error] };

    const requests: OutgoingRequest[] = [];
    const errors: AdapterError[] = [];
    for (const { imp, params } of imps) {
      for (const mt of MEDIA) {
        if (!imp[mt]) continue;
        const single: Imp = { ...(imp as Imp), tagid: params.adspaceId };
        for (const other of MEDIA) if (other !== mt) delete single[other];
        const pub = { id: params.publisherId };
        const placement = common.req.site ? { site: { ...common.req.site, publisher: pub } }
          : common.req.app ? { app: { ...common.req.app, publisher: pub } }
          : (common.req as Ext).dooh ? { dooh: { ...((common.req as Ext).dooh as Ext), publisher: pub } }
          : undefined;
        if (!placement) { errors.push({ kind: 'bad-input', message: 'Missing Site/App/DOOH.', impId: imp.id }); continue; }
        requests.push({
          method: 'POST', url: ctx.endpoint,
          headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' },
          body: { ...common.req, ...placement, imp: [single] },
          impIds: [imp.id],
        });
      }
    }
    return { requests, errors };
  },

  interpretResponse({ body, http }, ctx) {
    const res = body as BidResponse;
    const header = http.header('X-Smt-Adtype');
    const expires = Number(http.header('X-Smt-Expires'));
    const ttl = Number.isFinite(expires) && http.header('X-Smt-Expires') ? Math.max(0, Math.trunc((expires - ctx.now()) / 1000)) : 300;

    const bids: AdapterBid[] = [];
    const errors: AdapterError[] = [];
    for (const sb of res.seatbid ?? []) for (const raw of sb.bid ?? []) {
      // PBS-Go reads the header; Prebid.js reads mtype. Header first, mtype as the fallback.
      const adtype = header || (raw.mtype ? MTYPE[raw.mtype] : undefined);
      if (!adtype) { errors.push({ kind: 'bad-response', message: 'X-Smt-Adtype header is missing.' }); continue; }
      const mediaType = ADTYPE[adtype];
      if (!mediaType) { errors.push({ kind: 'bad-response', message: `Unknown markup type ${adtype}.` }); continue; }
      const ext = raw.ext as { duration?: unknown; curls?: unknown; net?: unknown } | undefined;
      if (ext && ((ext.duration !== undefined && typeof ext.duration !== 'number') || (ext.curls !== undefined && ext.curls !== null && !Array.isArray(ext.curls)))) {
        errors.push({ kind: 'bad-response', message: 'Invalid bid.ext.' }); continue;
      }
      let adm = raw.adm;
      if (mediaType === 'banner') adm = bannerMarkup(raw.adm ?? '', (ext?.curls as string[] | null) ?? []);
      if (mediaType === 'native') {
        try { adm = JSON.stringify(JSON.parse(raw.adm ?? '').native); } catch { errors.push({ kind: 'bad-response', message: `Invalid ad markup ${raw.adm}.` }); continue; }
      }
      bids.push({
        bid: { ...raw, adm, exp: ttl },
        mediaType,
        netRevenue: typeof ext?.net === 'boolean' ? ext.net : undefined,
        meta: { advertiserDomains: raw.adomain, networkName: raw.bidderName as string | undefined, agencyId: sb.seat },
        ...(mediaType === 'video' && ext ? { video: { duration: (ext.duration as number) ?? 0, primaryCategory: raw.cat?.[0] ?? '' } } : {}),
      });
    }
    return { bids, errors };
  },
};

function prepareCommon(request: BidRequest, client: string): { req: BidRequest } | { error: AdapterError } {
  const req: BidRequest = { ...(request as BidRequest), ext: { client } };
  if (request.user?.ext !== undefined) {
    const uext = request.user.ext as unknown;
    if (!uext || typeof uext !== 'object' || Array.isArray(uext)) return { error: { kind: 'bad-input', message: 'Invalid user.ext.' } };
    const { data, ...rest } = uext as Ext;
    if (data !== undefined) {
      const d = data as Ext;
      if (!d || typeof d !== 'object' || (d.yob !== undefined && typeof d.yob !== 'number') ||
        (d.gender !== undefined && typeof d.gender !== 'string') || (d.keywords !== undefined && typeof d.keywords !== 'string')) {
        return { error: { kind: 'bad-input', message: 'Invalid user.ext.data.' } };
      }
      req.user = {
        ...request.user,
        ...(d.gender ? { gender: d.gender } : {}), ...(d.yob ? { yob: d.yob } : {}), ...(d.keywords ? { keywords: d.keywords } : {}),
        ext: rest,
      };
    }
  }
  if (request.site?.ext !== undefined) {
    const sext = request.site.ext as unknown;
    const kw = (sext as { data?: { keywords?: unknown } } | null)?.data?.keywords;
    if (!sext || typeof sext !== 'object' || (kw !== undefined && typeof kw !== 'string')) return { error: { kind: 'bad-input', message: 'Invalid site.ext.' } };
    const { ext: _drop, keywords: _overwritten, ...site } = request.site as Ext; // PBS-Go overwrites keywords
    req.site = { ...site, ...(kw ? { keywords: kw } : {}) };
  }
  return { req };
}

/** PBS-Go's banner.go, byte for byte (Prebid.js's version escapes differently). */
function bannerMarkup(adm: string, curls: string[]): string {
  if (!curls.length) return adm;
  const clicks = curls.map(c => `fetch(decodeURIComponent('${goQueryEscape(c)}'.replace(/\\+/g, ' ')), {cache: 'no-cache'});`).join('');
  return `<div style="cursor:pointer" onclick="${clicks}">${adm}</div>`;
}

function goQueryEscape(s: string): string {
  return Array.from(new TextEncoder().encode(s), b => {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-_.~]/.test(c)) return c;
    if (c === ' ') return '+';
    return '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }).join('');
}
