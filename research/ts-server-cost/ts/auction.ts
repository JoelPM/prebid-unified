// An auction-shaped TypeScript server: the same shape of work as PBS's /openrtb2/auction for
// prebid-core's pbs-cpu-baseline load test. Runs unchanged on Node, Bun and Deno (node:http, node:zlib).
//
// Per request: parse ORTB JSON, validate, split per bidder (deep clone, imp.ext.bidder = params,
// strip other bidders), run each bidder's Adapter (MakeRequests), JSON-encode, gzip where PBS-Go's
// bidder-info says so, POST to the stub over keep-alive HTTP, parse the response, run MakeBids,
// validate bids, price-bucket, build targeting keys (winners + bidder keys), pick winners per imp,
// encode the response. No stored requests, cache, analytics, privacy enforcement or currency.
import http from 'node:http';
import zlib from 'node:zlib';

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

const STUB = process.env.STUB ?? 'http://127.0.0.1:9000';
const agent = new http.Agent({ keepAlive: true, maxSockets: 4000, maxFreeSockets: 2000 });

// ---- Adapters (shape-faithful sketches of the PBS-Go Hand-written Adapters) ----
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

// ---- Core: exchange ----
function cloneForBidder(req: BidRequest, bidder: string): BidRequest | null {
  const imps: Imp[] = [];
  for (const imp of req.imp) {
    const params = ((imp.ext?.prebid as Obj | undefined)?.bidder as Obj | undefined)?.[bidder];
    if (params === undefined) continue;
    const { prebid, ...rest } = imp.ext as Obj;
    imps.push({ ...structuredClone(imp), ext: { ...structuredClone(rest), bidder: structuredClone(params) } });
  }
  if (imps.length === 0) return null;
  // deep copy of the shared objects the adapter may touch, as PBS does per bidder
  return {
    ...req, imp: imps,
    site: req.site && structuredClone(req.site), device: req.device && structuredClone(req.device),
    user: req.user && structuredClone(req.user), regs: req.regs && structuredClone(req.regs),
    source: req.source && structuredClone(req.source), ext: { prebid: { bidder: null } } as Obj,
  };
}

function post(uri: string, body: unknown, gzip: boolean, timeoutMs: number): Promise<{ status: number; body: string }> {
  let payload: Buffer = Buffer.from(JSON.stringify(body));
  const headers: Record<string, string | number> = { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' };
  if (gzip) { payload = zlib.gzipSync(payload); headers['Content-Encoding'] = 'gzip'; }
  headers['Content-Length'] = payload.length;
  return new Promise((resolve, reject) => {
    const r = http.request(uri, { method: 'POST', agent, headers, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.end(payload);
  });
}

// Prebid "medium" price granularity: $0.10 increments up to $20
function priceBucket(price: number): string {
  const capped = Math.min(price, 20);
  return (Math.floor(capped / 0.1 + 1e-9) * 0.1).toFixed(2);
}

interface SeatBid { bidder: string; bids: TypedBid[] }

async function runBidder(bidder: string, req: BidRequest, tmax: number): Promise<SeatBid & { errs: string[]; ms: number }> {
  const t0 = performance.now();
  const adapter = adapters[bidder];
  const errs: string[] = [];
  if (!adapter) return { bidder, bids: [], errs: [`unknown bidder ${bidder}`], ms: 0 };
  const breq = cloneForBidder(req, bidder);
  if (!breq) return { bidder, bids: [], errs, ms: 0 };
  const { reqs, errs: e1 } = adapter.makeRequests(breq, `${STUB}/${bidder}`);
  errs.push(...e1);
  const results = await Promise.allSettled(reqs.map((rd) => post(rd.uri, rd.body, adapter.gzip, tmax)));
  const bids: TypedBid[] = [];
  const impIds = new Set(breq.imp.map((i) => i.id));
  for (const r of results) {
    if (r.status === 'rejected') { errs.push(String(r.reason)); continue; }
    if (r.value.status === 204) continue;
    if (r.value.status !== 200) { errs.push(`status ${r.value.status}`); continue; }
    const resp = JSON.parse(r.value.body) as BidResponse;
    for (const tb of (adapter.makeBids ?? defaultBids)(breq, resp)) {
      const b = tb.bid;
      if (!(b.price > 0) || !impIds.has(b.impid) || !b.crid || !b.id) { errs.push(`invalid bid ${b.id}`); continue; }
      bids.push(tb);
    }
  }
  return { bidder, bids, errs, ms: Math.round(performance.now() - t0) };
}

async function auction(raw: string): Promise<{ status: number; body: string }> {
  let req: BidRequest;
  try { req = JSON.parse(raw); } catch { return { status: 400, body: 'Invalid request: bad JSON' }; }
  if (!req.id || !Array.isArray(req.imp) || req.imp.length === 0) return { status: 400, body: 'Invalid request: id/imp' };
  if (!req.site && !req.app) return { status: 400, body: 'Invalid request: site or app' };
  for (const imp of req.imp) if (!imp.id || !imp.banner) return { status: 400, body: `Invalid request: imp ${imp.id}` };
  const bidders = new Set<string>();
  for (const imp of req.imp) for (const b of Object.keys(((imp.ext?.prebid as Obj)?.bidder as Obj) ?? {})) bidders.add(b);
  const tmax = Math.max(50, Math.min(req.tmax ?? 1000, 5000)) - 50;

  const seats = await Promise.all([...bidders].map((b) => runBidder(b, req, tmax)));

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

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url?.startsWith('/openrtb2/auction')) { res.writeHead(404); res.end(); return; }
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    auction(Buffer.concat(chunks).toString('utf8')).then(
      (r) => { res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(r.body); },
      (e) => { res.writeHead(500); res.end(String(e)); },
    );
  });
});
server.keepAliveTimeout = 60_000;
const port = Number(process.env.PORT ?? 8000);
server.listen(port, '127.0.0.1', () => console.error(`auction.ts listening on ${port} pid ${process.pid}`));
