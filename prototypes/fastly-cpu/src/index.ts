// PROTOTYPE — throwaway, never merged. Answers "Can a TypeScript auction fit Fastly Compute's CPU budget?"
// (JoelPM/prebid-unified#9). Port of research/ts-server-cost's auction.ts to Fastly Compute (StarlingMonkey).
//
// Routes:
//   POST /openrtb2/auction[?canned=1]  one 10-bidder auction. Bidder calls go to /stub/<bidder> on this same
//                                      service over dynamic backends, or with canned=1 use canned stub bytes
//                                      (no network; JSON encode + gzip of outgoing requests still happen).
//   POST /stub/<bidder>                returns the canned 3-bid stub response (the "bidder").
//   GET  /bench?iters=N                runs N canned auctions in one sandbox: first-run vs warm cost.
// Every response carries x-vcpu-ms (vCpuTime() at the end of the handler) and x-vcpu-start.
/// <reference types="@fastly/js-compute" />
import { vCpuTime } from 'fastly:compute';
import { Backend } from 'fastly:backend';
import REQ10 from '../fixtures/auction-10.json';
import STUB_RESP from '../fixtures/stub-resp.json';

declare const BUILD: string;
const REQ10_RAW = JSON.stringify(REQ10);
const CANNED = JSON.stringify(STUB_RESP);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
interface Format { w: number; h: number }
interface Imp { id: string; tagid?: string; banner?: { format?: Format[]; w?: number; h?: number }; bidfloor?: number; ext?: Obj }
interface BidRequest { id: string; imp: Imp[]; tmax?: number; cur?: string[]; site?: Obj; app?: Obj; device?: Obj; user?: Obj; regs?: Obj; source?: Obj; ext?: Obj }
interface Bid { id: string; impid: string; price: number; adm?: string; crid?: string; w?: number; h?: number; mtype?: number; adomain?: string[]; ext?: Obj; [k: string]: unknown }
interface BidResponse { id: string; cur?: string; seatbid?: { seat?: string; bid: Bid[] }[] }
interface RequestData { method: 'POST'; uri: string; body: unknown; headers?: Record<string, string> }
interface TypedBid { bid: Bid; type: 'banner' | 'video' | 'native' | 'audio' }
interface Adapter { gzip: boolean; makeRequests(r: BidRequest, uri: string): { reqs: RequestData[]; errs: string[] }; makeBids?(r: BidRequest, resp: BidResponse): TypedBid[] }

// ---- Adapters (unchanged from auction.ts) ----
const mtypeToType = (b: Bid): TypedBid['type'] => (b.mtype === 2 ? 'video' : b.mtype === 3 ? 'audio' : b.mtype === 4 ? 'native' : 'banner');
const defaultBids = (_r: BidRequest, resp: BidResponse): TypedBid[] =>
  (resp.seatbid ?? []).flatMap((sb) => sb.bid.map((bid) => ({ bid, type: mtypeToType(bid) })));
const bidderParams = (imp: Imp) => (imp.ext?.bidder ?? {}) as Obj;

const simple = (gzip: boolean, mutate: (imp: Imp, p: Obj, r: BidRequest) => void, perImp = false): Adapter => ({
  gzip,
  makeRequests(r, uri) {
    const errs: string[] = [];
    const imps: Imp[] = [];
    for (const imp of r.imp) {
      const p = bidderParams(imp);
      if (Object.keys(p).length === 0) { errs.push(`imp ${imp.id}: missing params`); continue; }
      mutate(imp, p, r);
      imps.push(imp);
    }
    if (imps.length === 0) return { reqs: [], errs };
    if (perImp) return { reqs: imps.map((imp) => ({ method: 'POST', uri, body: { ...r, imp: [imp] } })), errs };
    return { reqs: [{ method: 'POST', uri, body: { ...r, imp: imps } }], errs };
  },
});

const adapters: Record<string, Adapter> = {
  appnexus: simple(false, (imp, p) => {
    imp.ext = { appnexus: { placement_id: Number(p.placementId), use_pmt_rule: false }, gpid: imp.ext?.gpid ?? null };
  }),
  openx: {
    gzip: true,
    makeRequests(r, uri) {
      const imps: Imp[] = [];
      let delDomain = '';
      for (const imp of r.imp) {
        const p = bidderParams(imp);
        if (typeof p.unit !== 'string' && typeof p.unit !== 'number') continue;
        imp.tagid = String(p.unit);
        if (typeof p.customFloor === 'number') imp.bidfloor = p.customFloor;
        delDomain = (p.delDomain as string) ?? delDomain;
        imp.ext = p.customParams ? { customParams: p.customParams } : {};
        imps.push(imp);
      }
      const body = { ...r, imp: imps, ext: { bc: 'hb_pbs_1.0.0', delDomain } };
      return { reqs: imps.length ? [{ method: 'POST', uri, body }] : [], errs: [] };
    },
    makeBids: (r, resp) => {
      const byImp = new Map(r.imp.map((i) => [i.id, i]));
      return (resp.seatbid ?? []).flatMap((sb) => sb.bid.map((bid) => ({ bid, type: byImp.get(bid.impid)?.banner ? 'banner' as const : 'video' as const })));
    },
  },
  pubmatic: simple(true, (imp, p, r) => {
    const slot = String(p.adSlot ?? '');
    const at = slot.indexOf('@');
    imp.tagid = at >= 0 ? slot.slice(0, at).trim() : slot.trim();
    if (at >= 0 && imp.banner) {
      const [w, h] = slot.slice(at + 1).toLowerCase().split('x').map((s) => parseInt(s, 10));
      imp.banner = { ...imp.banner, w, h };
    }
    imp.ext = { pmZoneId: null, dfp_ad_unit_code: (imp.ext?.gpid as string) ?? null };
    if (r.site) r.site = { ...r.site, publisher: { ...(r.site.publisher as Obj), id: String(p.publisherId).trim() } };
  }),
  ix: simple(false, (imp, p) => {
    imp.ext = { ...(imp.ext ?? {}), siteID: String(p.siteId), sid: `${imp.banner?.format?.[0]?.w}x${imp.banner?.format?.[0]?.h}` };
  }),
  triplelift: simple(true, (imp, p) => {
    imp.tagid = String(p.inventoryCode);
    if (typeof p.floor === 'number') imp.bidfloor = p.floor;
    imp.ext = { tid: null, gpid: imp.ext?.gpid ?? null };
  }),
  sovrn: simple(true, (imp, p) => { imp.tagid = String(p.tagid ?? p.tagId ?? ''); imp.ext = {}; }),
  sharethrough: simple(false, (imp, p) => { imp.tagid = String(p.pkey); imp.ext = {}; }, true),
  criteo: simple(false, (imp, p) => { imp.ext = { zoneid: p.zoneId ?? null, networkid: p.networkId ?? null }; }),
  medianet: simple(true, (imp, p) => { imp.ext = { cid: p.cid ?? null, crid: p.crid ?? null }; }),
  smartadserver: simple(true, (imp, p) => { imp.tagid = String(p.formatId ?? ''); imp.ext = {}; }),
};

// ---- Core: exchange (unchanged except post()) ----
function cloneForBidder(req: BidRequest, bidder: string): BidRequest | null {
  const imps: Imp[] = [];
  for (const imp of req.imp) {
    const params = ((imp.ext?.prebid as Obj | undefined)?.bidder as Obj | undefined)?.[bidder];
    if (params === undefined) continue;
    const { prebid, ...rest } = imp.ext as Obj;
    imps.push({ ...structuredClone(imp), ext: { ...structuredClone(rest), bidder: structuredClone(params) } });
  }
  if (imps.length === 0) return null;
  return {
    ...req, imp: imps,
    site: req.site && structuredClone(req.site), device: req.device && structuredClone(req.device),
    user: req.user && structuredClone(req.user), regs: req.regs && structuredClone(req.regs),
    source: req.source && structuredClone(req.source), ext: { prebid: { bidder: null } } as Obj,
  };
}

async function gzipBytes(s: string): Promise<ArrayBuffer> {
  return new Response(new Response(s).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

let canned = false;
let backendCalls = 0;
async function post(uri: string, body: unknown, gzip: boolean, _timeoutMs: number): Promise<{ status: number; body: string }> {
  const json = JSON.stringify(body);
  const payload: string | ArrayBuffer = gzip ? await gzipBytes(json) : json;
  if (canned) return { status: 200, body: CANNED };
  const headers: Record<string, string> = { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' };
  if (gzip) headers['Content-Encoding'] = 'gzip';
  backendCalls++;
  const res = await fetch(uri, { method: 'POST', headers, body: payload } as RequestInit);
  return { status: res.status, body: await res.text() };
}

function priceBucket(price: number): string {
  const capped = Math.min(price, 20);
  return (Math.floor(capped / 0.1 + 1e-9) * 0.1).toFixed(2);
}

interface SeatBid { bidder: string; bids: TypedBid[] }

async function runBidder(bidder: string, req: BidRequest, tmax: number, stub: string): Promise<SeatBid & { errs: string[]; ms: number }> {
  const t0 = performance.now();
  const adapter = adapters[bidder];
  const errs: string[] = [];
  if (!adapter) return { bidder, bids: [], errs: [`unknown bidder ${bidder}`], ms: 0 };
  const breq = cloneForBidder(req, bidder);
  if (!breq) return { bidder, bids: [], errs, ms: 0 };
  const { reqs, errs: e1 } = adapter.makeRequests(breq, `${stub}/${bidder}`);
  errs.push(...e1);
  const results = await Promise.allSettled(reqs.map((rd) => post(rd.uri, rd.body, adapter.gzip, tmax)));
  const bids: TypedBid[] = [];
  const impIds = new Set(breq.imp.map((i) => i.id));
  for (const r of results) {
    if (r.status === 'rejected') { errs.push(String(r.reason)); continue; }
    if (r.value.status === 204) continue;
    if (r.value.status !== 200) { errs.push(`status ${r.value.status}: ${r.value.body.slice(0, 200)}`); continue; }
    const resp = JSON.parse(r.value.body) as BidResponse;
    for (const tb of (adapter.makeBids ?? defaultBids)(breq, resp)) {
      const b = tb.bid;
      if (!(b.price > 0) || !impIds.has(b.impid) || !b.crid || !b.id) { errs.push(`invalid bid ${b.id}`); continue; }
      bids.push(tb);
    }
  }
  return { bidder, bids, errs, ms: Math.round(performance.now() - t0) };
}

async function auction(raw: string, stub: string): Promise<{ status: number; body: string }> {
  let req: BidRequest;
  try { req = JSON.parse(raw); } catch { return { status: 400, body: 'Invalid request: bad JSON' }; }
  if (!req.id || !Array.isArray(req.imp) || req.imp.length === 0) return { status: 400, body: 'Invalid request: id/imp' };
  if (!req.site && !req.app) return { status: 400, body: 'Invalid request: site or app' };
  for (const imp of req.imp) if (!imp.id || !imp.banner) return { status: 400, body: `Invalid request: imp ${imp.id}` };
  const bidders = new Set<string>();
  for (const imp of req.imp) for (const b of Object.keys(((imp.ext?.prebid as Obj)?.bidder as Obj) ?? {})) bidders.add(b);
  const tmax = Math.max(50, Math.min(req.tmax ?? 1000, 5000)) - 50;

  const seats = await Promise.all([...bidders].map((b) => runBidder(b, req, tmax, stub)));

  const targetingCfg = ((req.ext?.prebid as Obj)?.targeting ?? null) as Obj | null;
  const winners = new Map<string, { seat: string; tb: TypedBid }>();
  for (const s of seats) for (const tb of s.bids) {
    const w = winners.get(tb.bid.impid);
    if (!w || tb.bid.price > w.tb.bid.price) winners.set(tb.bid.impid, { seat: s.bidder, tb });
  }
  const seatbid = seats.filter((s) => s.bids.length).map((s) => ({
    seat: s.bidder,
    bid: s.bids.map(({ bid, type }) => {
      const pb = priceBucket(bid.price);
      const size = `${bid.w ?? 0}x${bid.h ?? 0}`;
      const targeting: Record<string, string> = {};
      if (targetingCfg) {
        if (targetingCfg.includebidderkeys) {
          const k = s.bidder.slice(0, 20 - 6);
          targeting[`hb_pb_${k}`] = pb; targeting[`hb_bidder_${k}`] = s.bidder; targeting[`hb_size_${k}`] = size;
        }
        const w = winners.get(bid.impid);
        if (targetingCfg.includewinners && w && w.tb.bid === bid) {
          targeting.hb_pb = pb; targeting.hb_bidder = s.bidder; targeting.hb_size = size;
        }
      }
      return { ...bid, ext: { ...(bid.ext ?? {}), origbidcpm: bid.price, origbidcur: 'USD', prebid: { type, targeting, meta: { adaptercode: s.bidder } } } };
    }),
  }));
  const errors: Record<string, { code: number; message: string }[]> = {};
  const rtm: Record<string, number> = {};
  for (const s of seats) {
    rtm[s.bidder] = s.ms;
    if (s.errs.length) errors[s.bidder] = s.errs.map((message) => ({ code: 999, message }));
  }
  const out = { id: req.id, seatbid, cur: 'USD', ext: { responsetimemillis: rtm, tmaxrequest: req.tmax ?? 1000, ...(Object.keys(errors).length ? { errors } : {}), prebid: { auctiontimestamp: Date.now() } } };
  return { status: 200, body: JSON.stringify(out) };
}

// ---- Fastly entry ----
async function handle(event: FetchEvent): Promise<Response> {
  const start = vCpuTime();
  const req = event.request;
  const url = new URL(req.url);
  const done = (status: number, body: string, extra: Record<string, string> = {}) =>
    new Response(body, { status, headers: { 'content-type': 'application/json', 'x-vcpu-start': String(start), 'x-vcpu-ms': String(vCpuTime()), 'x-build': BUILD, ...extra } });

  if (url.pathname.startsWith('/stub/')) {
    await req.arrayBuffer();
    return done(200, CANNED);
  }
  if (url.pathname === '/openrtb2/auction' && req.method === 'POST') {
    canned = url.searchParams.get('canned') === '1';
    const raw = await req.text();
    const r = await auction(raw || REQ10_RAW, `https://${url.searchParams.get("stubhost") ?? url.host}/stub`);
    return done(r.status, r.body, { 'x-backend-calls': String(backendCalls) });
  }
  if (url.pathname === '/probe') {
    const target = url.searchParams.get('host') ?? 'www.fastly.com';
    const out: Record<string, string> = {};
    try { const r = await fetch(`https://${target}/`); out.implicit = `${r.status} ${r.headers.get('server') ?? ''}`; } catch (e) { out.implicit = String(e); }
    try {
      const be = new Backend({ name: `probe-${target}`, target, hostOverride: target, useSSL: true, sniHostname: target, certificateHostname: target });
      const r = await fetch(`https://${target}/`, { backend: be } as RequestInit); out.explicit = `${r.status} ${r.headers.get('server') ?? ''}`;
    } catch (e) { out.explicit = String(e); }
    const t = `https://${target}/stub/openx`;
    const tries: [string, RequestInit][] = [
      ['post-plain', { method: 'POST', body: '{}' }],
      ['post-json-hdr', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' } }],
      ['post-gzip', { method: 'POST', body: await gzipBytes('{}'), headers: { 'Content-Encoding': 'gzip' } }],
    ];
    for (const [k, init] of tries) { try { const r = await fetch(t, init); out[k] = `${r.status} ${(await r.text()).slice(0, 80)}`; } catch (e) { out[k] = String(e); } }
    const par = await Promise.allSettled(Array.from({ length: 12 }, () => fetch(t, { method: 'POST', body: '{}' }).then((r) => r.status)));
    out.parallel12 = par.map((x) => (x.status === 'fulfilled' ? x.value : String(x.reason))).join(',');
    return done(200, JSON.stringify(out));
  }
  if (url.pathname === '/bench') {
    canned = true;
    const iters = Math.min(Number(url.searchParams.get('iters') ?? 20), 500);
    const per: number[] = [];
    for (let i = 0; i < iters; i++) {
      const t = vCpuTime();
      await auction(REQ10_RAW, 'https://unused/stub');
      per.push(vCpuTime() - t);
    }
    return done(200, JSON.stringify({ iters, startVcpu: start, perAuctionVcpuMs: per }));
  }
  return done(404, '{"error":"not found"}');
}

addEventListener('fetch', (event) => event.respondWith(handle(event)));
