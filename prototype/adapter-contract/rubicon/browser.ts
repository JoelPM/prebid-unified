// PROTOTYPE, throwaway. Magnite's Browser part: the banner "fastlane" GET path of Prebid.js
// modules/rubiconBidAdapter.js (1,275 lines), one request per slot (non-SRA mode). The request is
// a query string, not a body. Video/native are not here: Prebid.js sends them to Magnite's own
// Prebid Server (`prebid-server.rubiconproject.com/openrtb2/auction`), which in Prebid Unified is a
// Handoff to a Delegate, not Adapter code (see FINDINGS.md).
import type { AdapterBid, AdapterCode, AdapterError, Bid, BidRequest, Ext, Imp, OutgoingRequest } from '../contract.ts';
import type { RubiconParams } from './server.ts';
import { SIZE_IDS } from './sizes.ts';

const ORDER = ['account_id', 'site_id', 'zone_id', 'size_id', 'alt_size_ids', 'p_pos', 'gdpr', 'gdpr_consent', 'us_privacy', 'gpp', 'gpp_sid', 'rp_schain'];
const ORDER_2 = ['x_liverampidl', 'ppuid', 'rf', 'p_geo.latitude', 'p_geo.longitude', 'kw'];
const ORDER_3 = ['tk_flint', 'x_source.tid', 'l_pb_bid_id', 'p_screen_res', 'rp_floor', 'rp_secure', 'tk_user_key'];
const MAS_PRIORITY = [15, 2, 9]; // 300x250, 728x90, 160x600

export const rubiconBrowser: AdapterCode<RubiconParams> = {
  buildRequests({ request, imps, maxBids }, ctx) {
    const requests: OutgoingRequest[] = [];
    const errors: AdapterError[] = [];
    for (const { imp, params, adUnitCode } of imps) {
      if (!imp.banner) {
        errors.push({ kind: 'bad-input', impId: imp.id, message: 'video/native go to Magnite\'s Prebid Server (a Delegate Handoff), not fastlane' });
        continue;
      }
      const sizes = params.sizes ?? masOrder((imp.banner.format ?? []).map(f => SIZE_IDS[`${f.w}x${f.h}`]).filter((n): n is number => !!n));
      if (!sizes.length) { errors.push({ kind: 'bad-input', impId: imp.id, message: 'no banner size maps to a Magnite size_id' }); continue; }
      const q = slotParams(request as BidRequest, imp as Imp, params, adUnitCode, sizes, maxBids, ctx.prebidVersion);
      const keys = [...ORDER, ...Object.keys(q).filter(k => /^eid_|^tpid_/.test(k)), ...ORDER_2,
        ...Object.keys(q).filter(k => /^tg_v/.test(k)), ...Object.keys(q).filter(k => /^tg_i/.test(k)), ...ORDER_3];
      const ordered = [...keys, ...Object.keys(q).filter(k => !keys.includes(k))];
      const qs = ordered.filter((k, i) => ordered.indexOf(k) === i)
        .filter(k => (typeof q[k] === 'string' && q[k] !== '') || typeof q[k] === 'number')
        .map(k => k === 'rp_schain' ? `${k}=${q[k]}` : `${k}=${encodeURIComponent(String(q[k]))}`)
        .join('&');
      // Prebid.js appends rand=Math.random(); a cache-buster from Core keeps fixtures deterministic.
      requests.push({ method: 'GET', url: `${ctx.endpoint}?${qs}&slots=1&rand=${ctx.uuid()}`, impIds: [imp.id] });
    }
    return { requests, errors };
  },

  interpretResponse({ body, sent }) {
    const res = body as { ads?: FastlaneAd[] } | undefined;
    const impid = sent.impIds[0];
    const bids: AdapterBid[] = [];
    for (const ad of res?.ads ?? []) {
      if (ad.status !== 'ok') continue;
      const [w, h] = (sizeName(ad.size_id) ?? '0x0').split('x').map(Number);
      const bid: Bid = {
        id: ad.impression_id ?? `${impid}-${bids.length}`, impid, price: ad.cpm ?? 0, w, h,
        crid: ad.creative_id || `${ad.network ?? ''}-${ad.advertiser ?? ''}`,
        adm: creative(ad.script ?? '', ad.impression_id ?? ''),
        ...(ad.deal ? { dealid: ad.deal } : {}),
        ...(ad.adomain ? { adomain: Array.isArray(ad.adomain) ? ad.adomain : [ad.adomain] } : {}),
        ...(ad.bid_cat?.length ? { cat: ad.bid_cat } : {}),
        exp: 360,
        mtype: 1,
      };
      bids.push({
        bid, mediaType: 'banner',
        meta: dropUndef({ advertiserId: ad.advertiser, networkId: ad.network, dsa: ad.dsa, primaryCatId: ad.bid_cat?.[0], secondaryCatIds: ad.bid_cat && ad.bid_cat.length > 1 ? ad.bid_cat.slice(1) : undefined }),
        // Prebid.js also builds `rubiconTargeting` from ad.targeting; nothing reads it (dead code), so dropped.
      });
    }
    bids.sort((a, b) => b.bid.price - a.bid.price);
    return { bids, currency: 'USD' };
  },
};

interface FastlaneAd {
  status?: string; impression_id?: string; size_id?: number; cpm?: number; creative_id?: string; network?: number; advertiser?: number;
  deal?: string; script?: string; adomain?: string | string[]; bid_cat?: string[]; dsa?: Ext; targeting?: { key: string; values: string[] }[];
}

function slotParams(request: BidRequest, imp: Imp, p: RubiconParams, adUnitCode: string | undefined, sizes: number[], maxBids: number | undefined, version: string): Ext {
  const device = (request.device ?? {}) as Ext & { w?: number; h?: number; ip?: string; ipv6?: string; sua?: Ext };
  const regs = (request.regs ?? {}) as Ext & { gdpr?: number; us_privacy?: string; gpp?: string; gpp_sid?: number[]; coppa?: number };
  const user = (request.user ?? {}) as Ext & { consent?: string; eids?: { source: string; uids?: { id: string; atype?: number; ext?: Ext }[]; inserter?: string; matcher?: string; mm?: number }[]; id?: string };
  const site = (request.site ?? {}) as Ext & { page?: string; mobile?: number; keywords?: string; ext?: { data?: Ext } };
  const source = (request.source ?? {}) as Ext & { tid?: string; schain?: { ver: string; complete: number; nodes: Ext[] } };
  const iext = (imp.ext ?? {}) as Ext & { tid?: string; gpid?: string; data?: Ext };
  const [lat, lon] = p.latLong ?? [];
  const floor = parseFloat(String(p.floor));
  const page = p.referrer ?? site.page ?? '';

  const q: Ext = {
    account_id: p.accountId, site_id: p.siteId, zone_id: p.zoneId,
    size_id: sizes[0], alt_size_ids: sizes.slice(1).join(',') || undefined,
    rp_floor: floor >= 0.01 ? floor : undefined,
    rp_hard_floor: imp.bidfloor && (imp.bidfloorcur ?? 'USD') === 'USD' ? imp.bidfloor : undefined, // was getFloor()
    rp_secure: '1',
    tk_flint: `pbjs_v${version}`,
    'x_source.tid': source.tid, 'x_imp.ext.tid': iext.tid,
    l_pb_bid_id: imp.id, ip: device.ip, ipv6: device.ipv6,
    p_screen_res: device.w && device.h ? `${device.w}x${device.h}` : undefined, // was window.screen
    tk_user_key: p.userId,
    'p_geo.latitude': isNaN(parseFloat(String(lat))) ? undefined : parseFloat(String(lat)).toFixed(4),
    'p_geo.longitude': isNaN(parseFloat(String(lon))) ? undefined : parseFloat(String(lon)).toFixed(4),
    'tg_fl.eid': adUnitCode,
    rf: page,
    p_pos: p.position === 'atf' || p.position === 'btf' ? p.position : ({ 1: 'atf', 3: 'btf' } as Record<number, string>)[(imp.banner as Ext & { pos?: number })?.pos ?? 0] ?? '',
    ...(user.id ? { ppuid: user.id } : {}), // was config.getConfig('user.id')
    ...(typeof site.mobile === 'number' ? { 'p_site.mobile': site.mobile } : {}),
    ...(regs.gdpr !== undefined ? { gdpr: regs.gdpr } : {}),
    ...(user.consent !== undefined ? { gdpr_consent: user.consent } : {}),
    ...(regs.us_privacy ? { us_privacy: encodeURIComponent(regs.us_privacy) } : {}),
    ...(regs.gpp ? { gpp: regs.gpp, gpp_sid: regs.gpp_sid?.toString() } : {}),
    rp_maxbids: maxBids,
    ...(regs.coppa === 1 ? { coppa: 1 } : {}),
  };
  for (const e of user.eids ?? []) {
    const u = e.uids?.[0]; if (!u) continue;
    q[`eid_${e.source}`] = [u.id, u.atype ?? '', '', e.inserter ?? '', e.matcher ?? '', e.mm ?? '', (u.ext?.rtiPartner ?? u.ext?.rtipartner ?? '') as string].join('^');
    const pp = q.ppuid ? undefined : e.uids?.find(x => x.ext?.stype === 'ppuid');
    if (pp?.id) q.ppuid = pp.id;
  }
  // FPD (subset of applyFPD): params.visitor/inventory and ext.data become tg_v./tg_i. keys.
  for (const [k, v] of Object.entries({ ...(user.ext as Ext | undefined)?.data as Ext, ...p.visitor })) q[`tg_v.${k}`] = flat(v);
  for (const [k, v] of Object.entries({ ...site.ext?.data, ...p.inventory })) q[`tg_i.${k}`] = flat(v);
  for (const [k, v] of Object.entries(iext.data ?? {})) {
    if (k === 'adserver') { const a = v as { name?: string; adslot?: string }; if (a.name === 'gam' && a.adslot) q['tg_i.dfp_ad_unit_code'] = a.adslot; }
    else q[`tg_i.${k}`] = flat(v);
  }
  if (q['tg_i.pbadslot']) delete q['tg_i.dfp_ad_unit_code'];
  const kw = p.keywords?.join(',') ?? site.keywords; if (kw) q.kw = kw;
  if (iext.gpid) q.p_gpid = iext.gpid;
  if (source.schain?.nodes?.every(n => 'asi' in n && 'sid' in n && 'hp' in n)) {
    q.rp_schain = `${source.schain.ver},${source.schain.complete}!` + source.schain.nodes.map(n => ['asi', 'sid', 'hp', 'rid', 'name', 'domain'].map(f => encodeURIComponent(String(n[f] ?? ''))).join(',')).join('!');
  }
  const sua = device.sua as { browsers?: { brand: string; version?: string[] }[]; mobile?: number; platform?: { brand?: string; version?: string[] }; model?: string } | undefined;
  if (sua) {
    if (Array.isArray(sua.browsers)) {
      q.m_ch_ua = sua.browsers.map(b => `"${b.brand}"|v="${b.version?.[0]}"`).join(',');
      q.m_ch_full_ver = sua.browsers.filter(b => (b.version?.length ?? 0) > 1).map(b => `"${b.brand}"|v="${b.version!.join('.')}"`).join(',');
    }
    if (sua.mobile !== undefined) q.m_ch_mobile = `?${sua.mobile}`;
    if (sua.platform) { q.m_ch_platform = sua.platform.brand; q.m_ch_platform_ver = sua.platform.version?.join('.'); }
    if (sua.model) q.m_ch_model = sua.model;
  }
  return q;
}

function flat(v: unknown): string | undefined {
  if (Array.isArray(v)) return v.filter(x => typeof x !== 'object').map(String).toString();
  if (v && typeof v === 'object') return undefined;
  return v === undefined ? undefined : String(v);
}

function masOrder(ids: number[]): number[] {
  return [...ids].sort((a, b) => {
    const pa = MAS_PRIORITY.indexOf(a), pb = MAS_PRIORITY.indexOf(b);
    if (pa === -1 && pb === -1) return 0;
    if (pa === -1) return 1; if (pb === -1) return -1;
    return pa - pb;
  });
}
function sizeName(id?: number) { return Object.entries(SIZE_IDS).find(([, v]) => v === id)?.[0]; }

function creative(script: string, impId: string): string {
  return `<html>
<head><script type='text/javascript'>inDapIF=true;</script></head>
<body style='margin : 0; padding: 0;'>
<!-- Rubicon Project Ad Tag -->
<div data-rp-impression-id='${impId}'>
<script type='text/javascript'>${script}</script>
</div>
</body>
</html>`;
}
function dropUndef<T extends Ext>(o: T): T { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T; }
