// PROTOTYPE, throwaway. Just enough Core to drive an Adapter through the contract:
// everything here is what the contract says Core does, so the Adapter doesn't have to.
import type {
  AdapterCode, AdapterContext, AdapterError, AdapterImp, AdapterManifest, Bid, BidRequest,
  Environment, Imp, MediaType, OutgoingRequest, Ext,
} from './contract.ts';

export interface CoreBid { bid: Bid; type: MediaType; seat?: string; meta?: unknown; ttl?: number; netRevenue?: boolean }
export interface CoreOutcome {
  sent: OutgoingRequest[];
  dropped: { impId: string; reason: string }[];
  errors: AdapterError[];
  currency: string;
  bids: CoreBid[];
}
export interface MockHttp { status: number; body?: unknown; headers?: Record<string, string> }

const RATES: Record<string, number> = { USD: 1, EUR: 1.1, GBP: 1.25 }; // 1 unit = n USD

export function contextFor<P>(m: AdapterManifest<P>, env: Environment, endpointOverride?: string): AdapterContext<{}, P> {
  const part = m.parts[env];
  if (!part) throw new Error(`${m.code} has no ${env} part: the pre-deploy check would refuse this Deployment`);
  return {
    endpoint: endpointOverride ?? part.endpoint,
    config: {},
    partConfig: (part.partConfig ?? {}) as never,
    prebidVersion: '11.0.0-unified',
    convertCurrency: (amount, from, to) =>
      RATES[from] && RATES[to] ? +(amount * RATES[from] / RATES[to]).toFixed(4) : undefined,
  };
}

/** Run one bidder through one auction, as Core would between bidder_request and processed_bidder_response. */
export function runBidder<Params, P>(
  manifest: AdapterManifest<P>, code: AdapterCode<Params, {}, P>, env: Environment,
  request: BidRequest, respond: (r: OutgoingRequest, i: number) => MockHttp, endpointOverride?: string,
): CoreOutcome {
  const ctx = contextFor(manifest, env, endpointOverride);
  const dropped: CoreOutcome['dropped'] = [];
  const imps: AdapterImp<Params>[] = [];

  for (const raw of request.imp) {
    const imp = structuredClone(raw);
    // 1. Media types the Manifest doesn't declare: Core skips the imp (PBS-Go did this in the Adapter).
    if (!manifest.adapter.mediaTypes.some(t => (imp as Record<string, unknown>)[t])) {
      dropped.push({ impId: imp.id, reason: 'no supported media type' }); continue;
    }
    // 2. Pull params out of ext and strip Prebid's ext.
    const ext = (imp.ext ?? {}) as Ext & { bidder?: Params; prebid?: { bidder?: Record<string, Params> } };
    const params = ext.prebid?.bidder?.[manifest.code] ?? ext.bidder;
    delete ext.bidder; delete ext.prebid;
    if (Object.keys(ext).length) imp.ext = ext; else delete imp.ext;
    // 3. JSON Schema (build-time compiled in the real thing).
    const why = validate(manifest.params as Schema, params);
    if (why) { dropped.push({ impId: imp.id, reason: `invalid params: ${why}` }); continue; }
    // 4. Floor into the Adapter's floor currency.
    const fc = manifest.adapter.floorCurrency;
    if (fc && imp.bidfloor && (imp.bidfloorcur ?? 'USD') !== fc) {
      const v = ctx.convertCurrency(imp.bidfloor, imp.bidfloorcur ?? 'USD', fc);
      if (v === undefined) { delete imp.bidfloor; delete imp.bidfloorcur; } else { imp.bidfloor = v; imp.bidfloorcur = fc; }
    }
    const ai = { imp, params: params as Params };
    const bad = code.checkParams?.(ai as AdapterImp<Params>);
    if (bad) { dropped.push({ impId: imp.id, reason: bad }); continue; }
    imps.push(ai as AdapterImp<Params>);
  }

  const out: CoreOutcome = { sent: [], dropped, errors: [], currency: 'USD', bids: [] };
  if (!imps.length) return out; // never call an Adapter with no imps

  const { ext: _e, ...rest } = request;
  const reqExt = { ...(request.ext ?? {}) }; delete reqExt.prebid;
  const visible: BidRequest = { ...rest, imp: imps.map(i => i.imp as Imp), ...(Object.keys(reqExt).length ? { ext: reqExt } : {}) };
  deepFreeze(visible); imps.forEach(deepFreeze); // the Adapter may not mutate its input

  const built = code.buildRequests({ request: visible, imps }, ctx);
  out.errors.push(...(built.errors ?? []));
  built.requests.forEach((sent, i) => {
    const origin = new URL(sent.url).origin;
    if (!manifestOrigins(manifest, env).includes(origin)) {
      out.errors.push({ kind: 'internal', message: `fetch to undeclared origin ${origin} refused` }); return;
    }
    out.sent.push(sent);
    const http = respond(sent, i);
    // 5. Status: Core's default.
    if (!manifest.adapter.handlesStatus) {
      if (http.status === 204) return;
      if (http.status !== 200) { out.errors.push({ kind: 'bad-response', message: `status ${http.status}` }); return; }
    }
    const body = manifest.adapter.responseFormat === 'openrtb' ? normalizeOrtb(http.body) : http.body;
    if (body === undefined) return;
    const res = code.interpretResponse({
      sent, request: visible, body,
      http: { status: http.status, header: n => http.headers?.[n.toLowerCase()] },
    }, ctx);
    out.errors.push(...(res.errors ?? []));
    out.currency = res.currency ?? 'USD';
    for (const b of res.bids) {
      out.bids.push({
        bid: b.bid, seat: b.seat, meta: b.meta,
        type: b.mediaType ?? mediaTypeOf(b.bid, visible.imp),
        ...(env === 'browser' ? manifest.adapter.bidDefaults : {}),
      });
    }
  });
  return out;
}

/** Core-owned fallback (was in PBS-Go's OpenX and many other Adapters): mtype, then the imp. */
function mediaTypeOf(bid: Bid, imps: readonly Imp[]): MediaType {
  switch (bid.mtype) { case 1: return 'banner'; case 2: return 'video'; case 3: return 'audio'; case 4: return 'native'; }
  const imp = imps.find(i => i.id === bid.impid);
  if (imp && !imp.banner && imp.video) return 'video';
  if (imp && !imp.banner && imp.native) return 'native';
  return 'banner';
}

/** prebid-core #26: typed fields null/0/"" read as absent; ext passes as received. Here: drop nulls on Bid. */
function normalizeOrtb(body: unknown): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const b = structuredClone(body) as { seatbid?: { bid?: Record<string, unknown>[] }[] };
  for (const sb of b.seatbid ?? []) for (const bid of sb.bid ?? [])
    for (const k of Object.keys(bid)) if (k !== 'ext' && (bid[k] === null || bid[k] === '')) delete bid[k];
  return b;
}

function manifestOrigins(m: AdapterManifest<unknown>, env: Environment) { return m.parts[env]?.fetchOrigins ?? []; }

/** Renders a Manifest user-sync template, the same way in Browser (pixel/iframe) and Server (/cookie_sync). */
export function renderSync(tpl: string, consent: { gdpr?: boolean; tcf?: string; gpp?: string; gppSid?: number[]; redirect?: string }) {
  const v: Record<string, string> = {
    gdpr: consent.gdpr === undefined ? '' : consent.gdpr ? '1' : '0',
    gdpr_consent: consent.tcf ?? '', gpp: consent.gpp ?? '', gpp_sid: (consent.gppSid ?? []).join(','),
    us_privacy: '', redirect: encodeURIComponent(consent.redirect ?? ''),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => encodeURIComponent(v[k] ?? '').replace(/%25/g, '%'));
}

// --- a tiny draft-04 subset, enough for OpenX's schema ------------------------------------------
interface Schema { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; anyOf?: Schema[]; pattern?: string; minimum?: number }
function validate(s: Schema, v: unknown, path = 'params'): string | undefined {
  if (v === undefined) return `${path} missing`;
  if (s.type) {
    const types = ([] as string[]).concat(s.type);
    const t = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    if (!types.includes(t === 'number' && Number.isInteger(v) && types.includes('integer') ? 'integer' : t)) return `${path} must be ${types.join('|')}`;
  }
  if (typeof v === 'string' && s.pattern && !new RegExp(s.pattern).test(v)) return `${path} doesn't match ${s.pattern}`;
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) return `${path} < ${s.minimum}`;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const r of s.required ?? []) if (!(r in o)) return `${path}.${r} is required`;
    for (const [k, sub] of Object.entries(s.properties ?? {})) if (k in o) { const e = validate(sub, o[k], `${path}.${k}`); if (e) return e; }
    if (s.anyOf && !s.anyOf.some(a => !validate(a, v, path))) return `${path} needs one of ${s.anyOf.map(a => a.required).join(' / ')}`;
  }
  return undefined;
}

function deepFreeze<T>(o: T): T { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; }
