// PROTOTYPE, throwaway. PubMatic ported once, from Prebid.js modules/pubmaticBidAdapter.js (883 lines
// plus ortbConverter, dealUtils, percentInView) and PBS-Go adapters/pubmatic/pubmatic.go (719 lines).
// Stresses: request-level params (ext.prebid.bidderparams), the alias it runs under, alternate
// bidder codes (seats), params merged across imps, an imp.ext whitelist built from params and
// imp.ext.data, byte-exact native adm extraction, and a lot of Prebid.js-only state and DOM.
import type { AdapterBid, AdapterCode, AdapterError, AdapterImp, Bid, BidMeta, BidRequest, BidResponse, Ext, Imp, MediaType } from '../contract.ts';
import type { PubmaticPartConfig } from './manifest.ts';

export interface PubmaticParams {
  publisherId: string;
  adSlot?: string; pmzoneid?: string; kadfloor?: string; dctr?: string; acat?: string[];
  wrapper?: { profile?: number; version?: number };
  keywords?: { key: string; value: string[] }[];
  // Prebid.js-only today
  profId?: string; verId?: string; deals?: string[]; bcat?: string[]; gender?: string; yob?: string;
  kadpageurl?: string; wiid?: string; hashedKey?: string; outstreamAU?: string;
}

const MTYPE: Record<number, MediaType> = { 1: 'banner', 2: 'video', 3: 'audio', 4: 'native' };

export const pubmatic: AdapterCode<PubmaticParams, {}, PubmaticPartConfig> = {
  checkParams({ imp, params }) {
    return parseAdSlot(params.adSlot ?? '', !!imp.banner).error;
  },

  buildRequests({ request, imps, requestParams }, ctx) {
    const errors: AdapterError[] = [];
    const rp = (requestParams ?? {}) as { wrapper?: { profile?: number; version?: number }; acat?: string[] };

    // Request-level values come from imps: first non-empty publisherId; wrapper filled until complete.
    const pubId = imps.map(i => i.params.publisherId.trim()).find(Boolean) ?? '';
    let profile = rp.wrapper?.profile ?? 0, version = rp.wrapper?.version ?? 0;
    for (const { params } of imps) {
      if (profile && version) break;
      const w = params.wrapper ?? (params.profId || params.verId ? { profile: toInt(params.profId), version: toInt(params.verId) } : undefined);
      if (!w) continue;
      if (!profile) profile = w.profile ?? 0;
      if (!version) version = w.version ?? 0;
    }

    const wrapper: Ext = {
      ...(profile ? { profile } : {}), ...(version ? { version } : {}),
      biddercode: ctx.bidderCode,                       // was: the first key of ext.prebid.aliases (PBS-Go) / bidderRequest.bidderCode
      ...(ctx.partConfig.wp ? { wp: ctx.partConfig.wp, wv: ctx.partConfig.wv?.replace('{{version}}', ctx.prebidVersion) } : {}),
      ...(ctx.partConfig.sendEpochAndWiid ? { wiid: imps[0].params.wiid ?? request.source?.tid ?? request.id } : {}),
    };
    const abc = ctx.alternateBidderCodes;
    const ext: Ext = {
      wrapper,
      ...(rp.acat ? { acat: rp.acat.map(a => a.trim()) } : {}),
      ...(abc === undefined ? {} : { marketplace: { allowedbidders: abc === 'all' ? ['all'] : ['pubmatic', ...abc] } }),
      ...(ctx.partConfig.sendEpochAndWiid ? { epoch: ctx.now() } : {}),
    };

    const dm = displayManager(request);
    const out: BidRequest = { ...(request as BidRequest), imp: imps.map(i => toPubmaticImp(i, dm)), ext };

    if (out.site) out.site = { ...out.site, publisher: { ...(out.site.publisher as Ext), id: pubId } };
    else if (out.app) out.app = { ...out.app, publisher: { ...(out.app.publisher as Ext), id: pubId } };

    // Prebid.js-only params, applied in every Environment (absent from PBS traffic today).
    const p0 = imps[0].params;
    const bcat = uniq([...(request as Ext & { bcat?: string[] }).bcat ?? [], ...imps.flatMap(i => i.params.bcat ?? [])].map(c => c.trim()).filter(c => c.length >= 3));
    if (bcat.length) (out as Ext).bcat = bcat;
    const acat = uniq([...(request as Ext & { acat?: string[] }).acat ?? [], ...imps.flatMap(i => i.params.acat ?? [])].map(c => c.trim()));
    if (acat.length) (out as Ext).acat = acat;
    if (p0.gender || p0.yob) out.user = { ...out.user, ...(p0.gender && !out.user?.gender ? { gender: p0.gender.trim() } : {}), ...(p0.yob && !out.user?.yob ? { yob: toInt(p0.yob) } : {}) };
    if (p0.kadpageurl && out.site) out.site = { ...out.site, page: p0.kadpageurl.trim() };
    // was: window.location.href.includes('pubmaticTest=true'); site.page carries the same URL everywhere.
    if (String((out.site as Ext | undefined)?.page ?? '').includes('pubmaticTest=true')) out.test = 1;

    return {
      requests: [{
        method: 'POST', url: ctx.endpoint,
        headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' },
        body: out, impIds: imps.map(i => i.imp.id),
      }],
      errors,
    };
  },

  interpretResponse({ body }) {
    const res = body as BidResponse & { seatbid?: { seat?: string; bid?: Ext[]; ext?: { buyid?: string } }[] };
    const bids: AdapterBid[] = [];
    const errors: AdapterError[] = [];
    for (const sb of res.seatbid ?? []) for (const raw of (sb.bid ?? []) as unknown as Bid[]) {
      const bid = { ...raw };
      if ((bid.cat?.length ?? 0) > 1) bid.cat = [bid.cat![0]];
      const mediaType = MTYPE[bid.mtype ?? 0];
      if (!mediaType) { errors.push({ kind: 'bad-response', message: `failed to parse bid mtype (${bid.mtype ?? 0}) for impression id ${bid.impid}` }); continue; }

      const ext = bid.ext as (Ext & { marketplace?: string; prebiddealpriority?: number; ibv?: boolean; video?: { duration?: number }; dspid?: number; advid?: string; dchain?: unknown; dsa?: object }) | undefined;
      if (ext !== undefined && (typeof ext !== 'object' || ext === null || Array.isArray(ext))) errors.push({ kind: 'bad-response', message: 'invalid bid.ext' });
      const e = ext && typeof ext === 'object' ? ext : undefined;

      if (mediaType === 'native' && typeof bid.adm === 'string') {
        const r = nativeAdm(bid.adm);
        if (r.error) errors.push({ kind: 'bad-response', message: r.error, impId: bid.impid }); else bid.adm = r.adm;
      }

      const advid = sb.seat || e?.advid;
      const meta: BidMeta = {
        mediaType: e?.ibv ? 'video' : mediaType,
        ...(e?.dspid ? { networkId: e.dspid, demandSource: e.dspid } : {}),
        ...(e?.dchain ? { dchain: e.dchain } : {}),
        ...(e?.dsa && Object.keys(e.dsa).length ? { dsa: e.dsa } : {}),
        ...(advid ? { advertiserId: advid as never, agencyId: advid, buyerId: advid } : {}),
        ...(bid.adomain?.length ? { advertiserDomains: bid.adomain, clickUrl: bid.adomain[0] } : {}),
        ...(raw.cat?.length ? { primaryCatId: raw.cat[0], secondaryCatIds: raw.cat } : {}),
      };
      bids.push({
        bid, mediaType, meta,
        ...(e?.marketplace ? { seat: e.marketplace } : {}),
        ...(e?.prebiddealpriority && e.prebiddealpriority > 0 ? { dealPriority: e.prebiddealpriority } : {}),
        // PBS-Go sets ext.prebid.video on every bid: duration from bid.ext.video, never a category.
        video: { duration: e?.video?.duration ?? 0, primaryCategory: '' },
        ...(sb.ext?.buyid ? { targeting: { hb_buyid_pubmatic: sb.ext.buyid } } : {}),
      });
    }
    return { bids, currency: res.cur || undefined, errors };
  },

  userSyncs({ consent, params }) {
    // Prebid.js: the sync URL is keyed on the publisher, which only params know.
    const pubId = params?.map(p => p.publisherId.trim()).find(Boolean);
    if (!pubId) return [];
    let q = pubId;
    if (consent.gdprApplies !== undefined || consent.tcf) q += `&gdpr=${consent.gdprApplies ? 1 : 0}&gdpr_consent=${encodeURIComponent(consent.tcf ?? '')}`;
    if (consent.usp) q += `&us_privacy=${encodeURIComponent(consent.usp)}`;
    if (consent.gpp && consent.gppSid?.length) q += `&gpp=${encodeURIComponent(consent.gpp)}&gpp_sid=${encodeURIComponent(consent.gppSid.join(','))}`;
    return [{ type: 'iframe', url: `https://ads.pubmatic.com/AdServer/js/user_sync.html?kdntuid=1&p=${q}` }];
  },
  // No onEvent: Prebid.js's onBidWon only accumulates `cpmAdjustment` in a module variable that the
  // NEXT request sends as ext.cpmAdjustment. The contract has no Adapter state, so it can't be ported.
};

function toPubmaticImp({ imp, params, adUnitCode }: AdapterImp<PubmaticParams>, dm?: [string, string]): Imp {
  const out: Imp & Ext = { ...(imp as Imp) };
  delete out.audio; // PubMatic doesn't bid on audio; a multi-format imp keeps its other formats

  if (dm && !out.displaymanager && !out.displaymanagerver) { out.displaymanager = dm[0]; out.displaymanagerver = dm[1]; }

  const slot = parseAdSlot(params.adSlot ?? '', !!imp.banner);
  if (params.hashedKey || slot.tagid) out.tagid = params.hashedKey || slot.tagid;
  if (out.banner) {
    let banner = { ...out.banner };
    if (slot.size) banner = { ...banner, w: slot.size[0], h: slot.size[1] };
    if (banner.w === undefined || banner.h === undefined) banner = { ...banner, w: banner.format?.[0]?.w, h: banner.format?.[0]?.h };
    out.banner = banner;
  }

  const kad = params.kadfloor !== undefined ? goParseFloat(params.kadfloor.trim()) : undefined;
  if (kad !== undefined) {
    const f = Math.max(kad, out.bidfloor ?? 0);
    if (f) out.bidfloor = f; else delete out.bidfloor;
  }

  // imp.ext is rebuilt from a whitelist, in PBS-Go's order; anything else in imp.ext is dropped.
  const src = (imp.ext ?? {}) as Ext & { data?: unknown; ae?: number; gpid?: string; skadn?: unknown };
  const ext: Ext = {};
  for (const kv of params.keywords ?? []) if (kv.value.length) ext[kv.key === 'pmZoneID' ? 'pmZoneId' : kv.key] = kv.value.join(',');
  if (params.dctr) ext.key_val = params.dctr;
  if (params.pmzoneid) ext.pmZoneId = params.pmzoneid;
  if (src.data && typeof src.data === 'object' && !Array.isArray(src.data)) fromImpExtData(src.data as Ext, ext);
  if (src.ae) ext.ae = src.ae;
  if (src.gpid) ext.gpid = src.gpid;
  if (src.skadn !== undefined && src.skadn !== null) ext.skadn = src.skadn;
  if (adUnitCode) ext.pbcode = adUnitCode; // Prebid.js; PBS-Go never sent the ad unit code
  if (Object.keys(ext).length) out.ext = ext; else delete out.ext;

  if (params.deals?.length) {
    const deals = params.deals.filter(d => typeof d === 'string' && d.length > 3).map(id => ({ id }));
    if (deals.length) out.pmp = { private_auction: 0, ...(out.pmp as Ext), deals: [...(((out.pmp as Ext)?.deals as unknown[]) ?? []), ...deals] };
  }
  return out;
}

/** PBS-Go's populateFirstPartyDataImpAttributes: GAM ad unit, then data keys appended to key_val. */
function fromImpExtData(data: Ext, ext: Ext) {
  const adserver = data.adserver as { name?: unknown; adslot?: unknown } | undefined;
  if (adserver?.name === 'gam' && typeof adserver.adslot === 'string' && adserver.adslot) ext.dfp_ad_unit_code = adserver.adslot;
  if (ext.dfp_ad_unit_code === undefined && typeof data.pbadslot === 'string') ext.dfp_ad_unit_code = data.pbadslot;
  let dctr = typeof ext.key_val === 'string' ? ext.key_val : '';
  for (const [k, v] of Object.entries(data)) {
    if (k === 'pbadslot' || k === 'adserver') continue;
    if (dctr.length) dctr += '|'; // PBS-Go writes the separator before it knows the value is usable
    const key = k.trim();
    if (typeof v === 'string') dctr += `${key}=${v.trim()}`;
    else if (typeof v === 'number' || typeof v === 'boolean') dctr += `${key}=${v}`;
    else if (Array.isArray(v) && v.length && v.every(x => typeof x === 'string')) dctr += `${key}=${v.map(x => x.trim()).join(',')}`;
  }
  if (dctr) ext.key_val = dctr.endsWith('|') ? dctr.slice(0, -1) : dctr;
}

/** 'slot', 'slot@WxH' or 'slot@WxH:extra'; PBS-Go's validateAdSlot and its error texts. */
function parseAdSlot(raw: string, isBanner: boolean): { tagid?: string; size?: [number, number]; error?: string } {
  const s = raw.trim();
  if (!s) return {};
  if (!s.includes('@')) return { tagid: s };
  const parts = s.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { error: `Invalid adSlot ${s}` };
  const dims = parts[1].toLowerCase().split('x');
  if (dims.length !== 2) return { error: `Invalid size provided in adSlot ${s}` };
  const w = goAtoi(dims[0].trim());
  if (w === undefined) return { error: `Invalid width provided in adSlot ${s}` };
  const h = goAtoi(dims[1].split(':')[0].trim());
  if (h === undefined) return { error: `Invalid height provided in adSlot ${s}` };
  return { tagid: parts[0].trim(), ...(isBanner ? { size: [w, h] as [number, number] } : {}) };
}

/** imp.displaymanager(ver) from app.ext.prebid.source/version, else app.ext.source/version (Prebid Mobile). */
function displayManager(request: BidRequest): [string, string] | undefined {
  const ext = (request.app as Ext | undefined)?.ext as (Ext & { prebid?: { source?: string; version?: string }; source?: string; version?: string }) | undefined;
  if (ext?.prebid?.source && ext.prebid.version) return [ext.prebid.source, ext.prebid.version];
  if (ext?.source && ext.version) return [ext.source, ext.version];
  return undefined;
}

/** Byte-exact `native` member of the adm JSON (PBS-Go uses jsonparser to avoid re-encoding). */
function nativeAdm(adm: string): { adm?: string; error?: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(adm); } catch { return { error: 'unable to unmarshal native adm' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'unable to unmarshal native adm' };
  if (!('native' in parsed)) return { adm };
  const span = topLevelMember(adm, 'native');
  return span ? { adm: span } : { error: 'unable to get native adm' };
}

/** Raw text of a top-level member's value in a JSON object string (last occurrence wins, like JSON.parse). */
function topLevelMember(json: string, name: string): string | undefined {
  let i = 0, depth = 0, found: string | undefined;
  const skipString = () => { i++; while (json[i] !== '"') { if (json[i] === '\\') i++; i++; } i++; };
  const ws = () => { while (/\s/.test(json[i] ?? '')) i++; };
  while (i < json.length) {
    const c = json[i];
    if (c === '"') {
      const start = i; skipString();
      if (depth === 1) {
        const key = JSON.parse(json.slice(start, i)); ws();
        if (json[i] === ':') {
          i++; ws(); const vStart = i;
          let d = 0;
          do {
            const ch = json[i];
            if (ch === '"') { skipString(); continue; }
            if (ch === '{' || ch === '[') d++;
            if (ch === '}' || ch === ']') d--;
            i++;
          } while (i < json.length && (d > 0 || !/[,}\]]/.test(json[i])));
          if (key === name) found = json.slice(vStart, i).trimEnd();
          continue;
        }
      }
      continue;
    }
    if (c === '{' || c === '[') depth++;
    if (c === '}' || c === ']') depth--;
    i++;
  }
  return found;
}

function goAtoi(s: string): number | undefined { return /^[+-]?\d+$/.test(s) ? parseInt(s, 10) : undefined; }
function goParseFloat(s: string): number | undefined { const n = Number(s); return s !== '' && Number.isFinite(n) ? n : undefined; }
function toInt(s?: string): number | undefined { const n = parseInt(s ?? '', 10); return Number.isNaN(n) ? undefined : n; }
function uniq<T>(a: T[]): T[] { return [...new Set(a)]; }
