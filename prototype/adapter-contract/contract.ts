// PROTOTYPE, throwaway. A stub of the Public API's Adapter contract, to react to.
// Ticket: "What is the Adapter contract?" (JoelPM/prebid-unified#16). Never merged.
//
// Shape in one line: an Adapter is two pure functions over OpenRTB, plus a Manifest section.
// It never fetches, never touches a Platform, never mutates its input. Core does the rest.

// ---------------------------------------------------------------------------------------------
// OpenRTB (minimal stand-in; which typed model Core uses is a separate ticket)
// ---------------------------------------------------------------------------------------------

export type Ext = Record<string, unknown>;
export interface Format { w?: number; h?: number }
export interface Banner { format?: Format[]; w?: number; h?: number; ext?: Ext }
export interface Video { mimes?: string[]; protocols?: number[]; w?: number; h?: number; ext?: Ext; [k: string]: unknown }
export interface Native { request?: string; ver?: string; ext?: Ext }
export interface Imp {
  id: string; banner?: Banner; video?: Video; native?: Native;
  tagid?: string; bidfloor?: number; bidfloorcur?: string; instl?: number; rwdd?: number; ext?: Ext;
}
export interface BidRequest {
  id: string; imp: Imp[]; at?: number; test?: number; cur?: string[];
  site?: Ext; app?: Ext; device?: Ext & { dnt?: number }; user?: Ext; regs?: Ext & { coppa?: number }; source?: Ext;
  ext?: Ext;
}
export interface Bid {
  id: string; impid: string; price: number; adm?: string; crid?: string; w?: number; h?: number;
  mtype?: number; cat?: string[]; dur?: number; adomain?: string[]; ext?: Ext; [k: string]: unknown;
}
export interface BidResponse { id?: string; seatbid?: { seat?: string; bid?: Bid[] }[]; cur?: string; nbr?: number; ext?: Ext }

export type DeepReadonly<T> =
  T extends (infer U)[] ? readonly DeepReadonly<U>[] :
  T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export type Environment = 'browser' | 'server' | 'edge';
export type MediaType = 'banner' | 'video' | 'native' | 'audio';

// ---------------------------------------------------------------------------------------------
// What Core hands the Adapter
// ---------------------------------------------------------------------------------------------

/**
 * Read-only context. Deliberately does NOT include the Environment: an Adapter's output depends
 * only on its input, so the same fixture gives the same request in Browser, Server and Edge, and
 * a Handoff can move the Adapter without changing what the bidder sees. What differs per
 * Environment is data in the Manifest part (`partConfig`, endpoint), not a branch in code.
 */
export interface AdapterContext<Config, PartConfig> {
  /** The endpoint Core resolved: Manifest part default, overridden by the Operator. */
  readonly endpoint: string;
  /** Operator/account config, validated against the Manifest's `config` schema. */
  readonly config: DeepReadonly<Config>;
  /** Static per-Environment data from the Manifest part. */
  readonly partConfig: DeepReadonly<PartConfig>;
  readonly prebidVersion: string;
  /** Core's currency service. undefined = no rate. */
  convertCurrency(amount: number, from: string, to: string): number | undefined;
  /** v2 (Smaato TTL header, Kargo `ts`): Core's clock, epoch ms. Fixed in fixtures. */
  now(): number;
  /** v2 (Kargo sync seed): a random UUID from Core, deterministic in fixtures. */
  uuid(): string;
  /** v3 (pubmatic): the code the Operator runs this Adapter under: the Manifest code, or an alias
   *  the Operator defined (PBS ext.prebid.aliases, which Core strips). PubMatic sends it as wrapper.biddercode. */
  readonly bidderCode: string;
  /** v3 (pubmatic): seats the Operator lets this bidder bid as (PBS ext.prebid.alternatebiddercodes,
   *  Prebid.js bidderSettings.allowedAlternateBidderCodes). undefined = not configured; [] = own code only. */
  readonly alternateBidderCodes?: readonly string[] | 'all';
}

/**
 * One imp this bidder was asked to bid on, with its params already pulled out of
 * `imp.ext.prebid.bidder.<code>` / `imp.ext.bidder`, validated against the Manifest's JSON Schema
 * (invalid params never reach the Adapter: Core drops that bidder for that imp and records an
 * outcome), and typed. `imp.ext.prebid` and `imp.ext.bidder` are stripped from `imp`.
 * `imp.bidfloor` is already in the Manifest's `floorCurrency` if one is declared.
 */
export interface AdapterImp<Params> {
  readonly imp: DeepReadonly<Imp>;
  readonly params: DeepReadonly<Params>;
  /** v2 (OpenX `divid`, Kargo `code`): the ad unit code / PBS `imp.ext.prebid.adunitcode`, which
   *  Core strips with the rest of `ext.prebid`. */
  readonly adUnitCode?: string;
  /** v2 (Kargo): Prebid.js's per-ad-unit counters. Browser only; absent elsewhere. */
  readonly history?: { readonly adUnitRequests: number; readonly bidderRequests: number; readonly bidderWins: number };
  /** v3 (ix): Core's resolved floor per media type and size (Prebid.js getFloor({mediaType, size})),
   *  in the Manifest's floorCurrency. imp.bidfloor alone can't say "300x250 floors at 1.20, 728x90 at 2.00". */
  readonly floors?: readonly { readonly mediaType: MediaType; readonly w?: number; readonly h?: number; readonly floor: number; readonly currency: string }[];
}

/** v2 (Kargo): values of the Device Storage keys this part declares in its Manifest, read by Core
 *  under the deviceAccess activity. Browser: cookies + localStorage. Server/Edge: cookies from the
 *  incoming request only (first-party only if the Environment is on the publisher's domain). An
 *  Adapter never touches storage itself, and never writes in this version. */
export interface DeviceStorageRead {
  readonly cookies: Readonly<Record<string, string | undefined>>;
  readonly localStorage: Readonly<Record<string, string | undefined>>;
}

/** v2 (Kargo `sid`, `requestCount`): page-scoped facts Core keeps. Browser only. */
export interface PageInfo {
  readonly viewId: string;
  /** How many times this bidder was called on this page before this auction. */
  readonly bidderRequestCount: number;
}

export interface BuildRequestsInput<Params> {
  /**
   * The redacted BidRequest this bidder may see (consent/activity controls already applied,
   * the bidder_request Stage already run), with `imp` = only this bidder's imps, in order, and
   * `ext.prebid` stripped. In every Environment, including Browser: Browser Core converts ad units
   * to OpenRTB before any Adapter runs (Prebid.js's ortbConverter becomes Core).
   */
  readonly request: DeepReadonly<BidRequest>;
  readonly imps: readonly AdapterImp<Params>[];
  readonly storage?: DeviceStorageRead;
  readonly page?: PageInfo;
  /** v3 (ix): the integration that called this Environment (PBS `ext.prebid.channel`), e.g.
   *  { name: 'pbjs', version: '10.2.0' } on a Server reached by a Browser Handoff. */
  readonly channel?: { readonly name: string; readonly version?: string };
  // v3 (rubicon): multibid is a Core feature; Core strips ext.prebid, so it hands the Adapter
  // this bidder's limit (PBS `ext.prebid.multibid[].maxbids`, Prebid.js `bidLimit`).
  readonly maxBids?: number;
  /** v3 (pubmatic): request-level params for this bidder (PBS ext.prebid.bidderparams.<code>,
   *  which Core strips with ext.prebid). Not yet schema'd in the Manifest. */
  readonly requestParams?: DeepReadonly<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------------------------
// What the Adapter returns
// ---------------------------------------------------------------------------------------------

/** A request for Core's scheduler to send. Core serializes, compresses, applies timeouts,
 *  enforces the Manifest's fetch origins and the Platform's fan-out limit. */
export interface OutgoingRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  /** An object is sent as JSON; a string as-is. */
  body?: unknown;
  /** Which imps this request covers; Core uses it for outcomes and timeouts. */
  impIds: string[];
}

export interface AdapterError {
  kind: 'bad-input' | 'bad-response' | 'internal';
  message: string;
  impId?: string;
}

export interface BuildRequestsResult {
  requests: OutgoingRequest[];
  /** Imps skipped or requests not built; each becomes a recorded outcome, never a throw. */
  errors?: AdapterError[];
}

export interface InterpretResponseInput {
  /** What buildRequests produced for this call. */
  readonly sent: DeepReadonly<OutgoingRequest>;
  /** The BuildRequestsInput.request, for imp lookups. */
  readonly request: DeepReadonly<BidRequest>;
  // v3 (rubicon): the AdapterImps this request covers (by sent.impIds), so params can affect
  // interpretation (PBS-Go Rubicon's per-imp debug.cpmoverride) without being echoed in the body.
  readonly imps?: readonly AdapterImp<unknown>[];
  /**
   * Only 200 responses reach the Adapter by default: Core turns 204 into "no bid" and any other
   * status into a `bad-response` outcome (Manifest `handlesStatus: true` opts out). The body is
   * parsed by the Manifest's `responseFormat` and, for 'openrtb', typed fields normalized
   * (null/0/"" = absent; ext as received).
   */
  readonly http: { readonly status: number; header(name: string): string | undefined };
  readonly body: unknown;
}

export interface BidMeta {
  networkId?: number; advertiserId?: number; brandId?: number;
  advertiserDomains?: string[]; [k: string]: unknown;
}

export interface AdapterBid {
  bid: Bid;
  /** Optional: Core derives it from bid.mtype, then from the imp (banner > video > native). */
  mediaType?: MediaType;
  /** Goes to bid.ext.prebid.meta. */
  meta?: BidMeta;
  seat?: string;
  /** v2 (Smaato `bid.ext.net`): overrides Manifest bidDefaults.netRevenue. TTL is OpenRTB `bid.exp`. */
  netRevenue?: boolean;
  /** v2 (Smaato `bid.ext.duration`): overrides Core's bid.dur / bid.cat[0] derivation. */
  video?: { duration?: number; primaryCategory?: string };
  /** v3 (ix outstream): a renderer script for Browser Core's Rendering to load through Script
   *  Loading; its origin must be declared like a fetch origin. Browser only. */
  renderer?: { url: string };
  /** v3 (pubmatic `ext.prebiddealpriority`): PBS deal tier priority. */
  dealPriority?: number;
  /** v3 (pubmatic `hb_buyid_pubmatic`): extra ad server targeting keys for this bid. */
  targeting?: Record<string, string>;
}

export interface InterpretResponseResult {
  /** v3 (ix feature toggles): Device Storage writes, only to keys this part declares; Core applies
   *  them under the deviceAccess activity, after the auction. null deletes. */
  storageWrites?: { localStorage?: Record<string, string | null> };
  bids: AdapterBid[];
  /** Defaults to 'USD'. Core converts to the auction currency. */
  currency?: string;
  errors?: AdapterError[];
}

export interface AdapterCode<Params, Config = {}, PartConfig = {}> {
  /** Cross-field checks the JSON Schema can't express. Return a reason to drop the imp. */
  checkParams?(imp: AdapterImp<Params>, ctx: AdapterContext<Config, PartConfig>): string | undefined; // v3 (ix): ctx, since IX's rule depends on config.exchangeId
  buildRequests(input: BuildRequestsInput<Params>, ctx: AdapterContext<Config, PartConfig>): BuildRequestsResult;
  interpretResponse(input: InterpretResponseInput, ctx: AdapterContext<Config, PartConfig>): InterpretResponseResult;
  /** v2 (Kargo onTimeout; 32% of Prebid.js Adapters have such handlers): react to a Public API
   *  event with fire-and-forget beacons that Core sends as Deferred Work through the scheduler. */
  onEvent?(event: AdapterEvent, ctx: AdapterContext<Config, PartConfig>): OutgoingRequest[];
  /** v2 ALTERNATIVE to data-only syncs (Kargo): Browser-part code computing sync URLs from its own
   *  storage. Server/Edge still answer /cookie_sync from the Manifest templates. */
  userSyncs?(input: { storage?: DeviceStorageRead; consent: SyncConsent; /** v3 (pubmatic: sync URL carries publisherId) */ params?: readonly DeepReadonly<Params>[] }, ctx: AdapterContext<Config, PartConfig>): { type: 'iframe' | 'image'; url: string }[];
}

export type AdapterEvent =
  | { type: 'timeout'; auctionId: string; impIds: string[]; timeoutMs: number }
  | { type: 'bidWon'; auctionId: string; bid: DeepReadonly<Bid> }
  | { type: 'bidderError'; auctionId: string; status: number };

export interface SyncConsent { gdprApplies?: boolean; tcf?: string; usp?: string; gpp?: string; gppSid?: number[] }

// ---------------------------------------------------------------------------------------------
// The Adapter's section of the Manifest (ADR 0005), data only
// ---------------------------------------------------------------------------------------------

export type ConsentMacro = '{{gdpr}}' | '{{gdpr_consent}}' | '{{us_privacy}}' | '{{gpp}}' | '{{gpp_sid}}' | '{{redirect}}';

export interface UserSyncTemplate {
  /** URL template; macros: {{gdpr}} {{gdpr_consent}} {{us_privacy}} {{gpp}} {{gpp_sid}} {{redirect}}
   *  (Server cookie-sync redirect back to /setuid) and {{config.<key>}}. No params, no response data:
   *  a cookie_sync call has no auction behind it. */
  url: string;
  /** Macro the bidder replaces with its user ID in the redirect. */
  userMacro?: string;
}

export interface AdapterManifestSection {
  mediaTypes: MediaType[];
  /** Where Core sends this Adapter: site/app/dooh. */
  channels: ('site' | 'app' | 'dooh')[];
  /** Core converts imp.bidfloor into this currency before the Adapter runs; drops the floor if it can't. */
  floorCurrency?: string;
  responseFormat: 'openrtb' | 'json' | 'text';
  handlesStatus?: boolean;
  compression?: 'gzip';
  /** Data-only: Core fires these in Browser and answers /cookie_sync with them on Server/Edge. */
  userSync?: { iframe?: UserSyncTemplate; image?: UserSyncTemplate };
  /** Defaults for Browser-facing bid fields Prebid.js needs. */
  bidDefaults?: { ttl?: number; netRevenue?: boolean; /** v3 (pubmatic: banner 360, video/native 1800) */ ttlByMediaType?: Partial<Record<MediaType, number>> };
}

export interface ManifestPart<PartConfig> {
  /** v2 (Kargo): this part's code, when parts don't share one. The code still never sees the
   *  Environment; choosing code per part is a Manifest decision. */
  code?: string;
  capabilities: ('fetch' | 'deviceStorage')[];
  /** v2 (Kargo): the keys Core reads for it; also feeds the IAB Device Storage disclosure. */
  deviceStorage?: { cookies?: string[]; localStorage?: string[] };
  /** v2 (Kargo): overrides adapter.responseFormat when parts speak different wire formats. */
  responseFormat?: 'openrtb' | 'json' | 'text';
  /** Fixed, config-templated or a subdomain wildcard under a Vendor-named domain. */
  fetchOrigins: string[];
  endpoint: string;
  partConfig?: PartConfig;
}

export interface AdapterManifest<PartConfig = {}> {
  code: string;
  owner: string;
  version: string;
  publicApi: string;
  kind: 'adapter';
  gvlId?: number;
  params: object; // JSON Schema
  config?: object; // JSON Schema
  parts: Partial<Record<Environment, ManifestPart<PartConfig>>>;
  adapter: AdapterManifestSection;
}
