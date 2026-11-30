# The feature union of Prebid.js, PBS-Go and PBS-Java

Research for [#2](https://github.com/JoelPM/prebid-unified/issues/2). Terms follow [`GLOSSARY.md`](../../GLOSSARY.md).

**Sources.** Local clones (paths below are relative to each repo):

| Host | Repo | Commit |
|---|---|---|
| Prebid.js (11.55.0-pre) | `prebid/Prebid.js` | `c5304743bddd390626a3e19f65fee3aa2e1fcc9c` |
| PBS-Go | `prebid/prebid-server` | `0f7916bfd975b82a185e9677d8196d94b2ea4dcc` |
| PBS-Java | `prebid/prebid-server-java` | `59b06c91ca5ca2b9ce4da4c439c76b23443dc6d0` |

Plus docs.prebid.org ([PBS feature index](https://docs.prebid.org/prebid-server/features/pbs-feature-idx.md), [PBS endpoint overview](https://docs.prebid.org/prebid-server/endpoints/pbs-endpoint-overview.md), [admin endpoints](https://docs.prebid.org/prebid-server/endpoints/pbs-endpoint-admin.md), [Prebid Cache endpoints](https://docs.prebid.org/prebid-server/endpoints/pbs-endpoints-pbc.md)). Adapter-level Go/Java drift is prior art in [prebid-core](https://github.com/JoelPM/prebid-core/issues/1) and is cited, not re-measured.

## Answer in brief

1. **The union has about 25 feature categories.** Most (the auction, media types, currency, floors, targeting, bid adjustments, multibid, schain, FPD, DSA, consent/privacy enforcement, aliases, rules-based shaping) exist in all three Hosts. That shared set is the natural **Core**.
2. **Each side also has its own features.** Browser-only: ad rendering, ad-server integration (GPT/GAM), CMP consent collection, User ID and RTD Vendor Modules, size mapping, viewability, storage control, the video-player module. Server-only: accounts, stored requests and responses, Prebid Cache, AMP and video endpoints, server-side user sync (`/cookie_sync`, `/setuid`, the `uids` cookie), events/vtrack, the hook-module pipeline, bidder info endpoints, metrics and admin.
3. **Go and Java mostly differ through one-sided features, not drift.** Java has more: geo lookup, USNat/US-custom-logic privacy modules, profiles, secondary bidders, circuit breakers, S3 settings, a `processed_bidder_response` hook stage, logging admin endpoints, and 7 hook modules Go lacks. Go has ads.cert, `ext.prebid.macros`, Scope3 RTD and a live `/openrtb2/video`. Behavioral drift exists too: bidder-param validation, imp/bidderparams merging, `/vtrack` methods, which port the admin endpoints are on, and Adapter details.
4. **Docs.prebid.org's Go/Java feature matrix is stale in places.** It marks Go without a custom targeting prefix and without preferred media type, but Go has both. Treat code as the oracle.
5. **External contracts a shim must cover:** 13 public PBS HTTP routes plus admin routes (all listed below); the `ext.prebid` request/response extension, whose fields differ between the two servers; the uids cookie; the Prebid Cache API; and the `pbjs` global (about 50 API methods, `que`/`cmd`, config keys, the ad unit shape, about 40 events, and the Vendor Module registration APIs).

## 1. Feature categories and which Host has each

Legend: **Y** = present in Core code, **M** = available only as a Vendor Module or opt-in Core module, **–** = absent, **n/a** = not meaningful in that Environment.

### 1a. Shared by all three (Core candidates)

| Category | Prebid.js | PBS-Go | PBS-Java | Representative source |
|---|---|---|---|---|
| Auction orchestration (bidder fan-out, timeouts/tmax, bid collection) | Y | Y | Y | pbjs `src/auction.ts`, `src/adapterManager.ts`; Go `exchange/exchange.go`; Java `auction/ExchangeService.java` |
| Bidder Adapters (551 pbjs / ~290 Go / ~285 Java) | Y | Y | Y | pbjs `modules/*BidAdapter`; Go `adapters/`; Java `bidder/` |
| Bidder aliases, alternate bidder codes | Y | Y | Y | `pbjs.aliasBidder`; `ext.prebid.aliases`, `alternatebiddercodes` |
| Media types: banner, video, native, audio; multiformat | Y | Y | Y | pbjs `src/banner.ts`, `video.ts`, `native.ts`, `audio.ts` |
| Currency conversion | M (`currency`) | Y | Y | Go `currency/`; Java `currency/` |
| Price floors (fetch, enforce, signal) | M (`priceFloors`) | Y | Y | Go `floors/`; Java `floors/` |
| Price granularity and targeting keys (`hb_pb`, `hb_bidder`, …) | Y | Y | Y | pbjs `src/targeting.ts`, `cpmBucketManager.ts`; Go `exchange/targeting.go`; Java `TargetingKeywordsCreator.java` |
| Bid adjustments (factors, rule-based) | Y (`bidderSettings`) | Y | Y | Go `bidadjustment/`; Java `bidadjustments/` |
| Multibid | M (`multibid`) | Y | Y | `ext.prebid.multibid` |
| Deals prioritisation | Y | Y | Y | `targeting.includedeals` / `supportdeals` |
| Supply chain (schain, host node) | M (`schain`, `dchain`) | Y | Y | Go `schain/`; Java `SupplyChainResolver.java` |
| First-party data (global, bidder-specific) | Y (`ortb2`, `setBidderConfig`) | Y | Y | Go `firstpartydata/`; Java `FpdResolver.java` |
| DSA | M (`dsaControl`) | Y | Y | Go `dsa/`; Java `DsaEnforcer.java` |
| Consent and privacy enforcement: TCF, GPP, USP, COPPA, GPC, activity controls | Y (activities in `src/activities`, `tcfControl`, `gppControl_*`) | Y | Y | Go `privacy/`, `gdpr/`; Java `privacy/`, `activity/` |
| Bid-response validation / filtering | M (`bidResponseFilter`) | Y | Y | `auction.validations` (Java), `exchange/bidder_validate_bids.go` |
| Rules-based traffic shaping | M (`rules`, "shapingRules") | M (`modules/prebid/rulesengine` + `rules/`) | M (`extra/modules/pb-rule-engine`) | |
| Analytics Vendor Modules | M (68) | M (agma, pubstack, file) | M (agma, greenbids, liveintent, pubstack, log) | pbjs `*AnalyticsAdapter`; Go `analytics/`; Java `analytics/reporter/` |
| Debug / test flags | Y (`debugging`) | Y | Y | `ext.prebid.debug`, `test` |
| Privacy Sandbox: Topics | M (`topicsFpdModule`) | Y | Y | Go `privacysandbox/topics.go`; Java `SecBrowsingTopicsResolver.java` |

### 1b. Browser-only (Prebid.js)

| Category | Prebid.js | Notes |
|---|---|---|
| Ad rendering (`renderAd`, safe/cross-origin creatives, renderers, native rendering) | Y | `src/adRendering.ts`, `secureCreatives.js`, `Renderer.ts`, `modules/safeRendering`, `nativeRendering`. PBS returns markup only. |
| Ad-server integration (GPT targeting, GAM video URLs, `gptPreAuction`) | Y / M | `setTargetingForGPTAsync`, `modules/gamAdServerVideo` |
| Consent collection from a CMP | M | `consentManagementTcf/Gpp/Usp/Gcm`. PBS only receives the consent strings. |
| User ID Vendor Modules (67) and EID generation | M | `modules/userId`, `*IdSystem`. PBS has no ID Vendor Module kind; one Java hook module (`live-intent-omni-channel-identity`) is the closest thing. |
| RTD Vendor Modules (71) | M | `modules/rtdModule`, `*RtdProvider`. In PBS these become hook modules (below). |
| Client-side user sync (iframe/pixel triggered by Adapters) | Y | `src/userSync.ts` |
| Size mapping, labels | M | `sizeMapping`, `sizeMappingV2` |
| Viewability, billing, click tracking | M | `bidViewability`, `bidViewabilityIO`, `bidClickTracking`, `triggerBilling` |
| Storage access control and disclosures | Y / M | `src/storageManager.ts`, `modules/storageControl` |
| Video player integration | M | `modules/videoModule`, 3 `*VideoProvider` |
| Bid cache / reuse across auctions | Y | `useBidCache` |
| Server-to-server handoff to PBS | M | `modules/prebidServerBidAdapter`, the `s2sConfig` key. This is today's Browser→Server auction handoff. |
| PAAPI | – (removed) | `bidderFactory.ts` still accepts `paapi` replies and ignores them. Both PBSes still pass fledge auction configs through. |

### 1c. Server-only (PBS-Go and PBS-Java)

| Category | PBS-Go | PBS-Java | Notes |
|---|---|---|---|
| Accounts / per-account config | Y | Y | Go `account/`; Java `settings/` |
| Stored requests, stored imps, stored responses | Y | Y | Go `stored_requests/`, `stored_responses/` |
| Settings backends | DB, file, HTTP | DB, file, HTTP, **S3** | Go `stored_requests/backends/`; Java `settings/*ApplicationSettings.java` |
| Prebid Cache client (bids, VAST, winning-only) | Y | Y | Go `prebid_cache_client/`; Java `cache/` |
| AMP endpoint | Y | Y | `/openrtb2/amp` |
| Long-form video endpoint, category mapping, ad pods | Y | Y (endpoint **off by default, deprecated**) | Java `video.enable-deprecated-endpoint: false` in `application.yaml` and `ApplicationServerConfiguration.java` |
| Server-side user sync (`/cookie_sync`, `/setuid`, `/getuids`, `/optout`, uids cookie) | Y | Y | Go `usersync/`; Java `cookie/` |
| Events and VAST tracking (`/event`, `/vtrack`) | Y | Y | |
| Hook-module pipeline (stages, execution plans) | Y | Y | Go `hooks/`; Java `hooks/` |
| Bidder info and params schema endpoints | Y | Y | `/info/bidders`, `/bidders/params` |
| Request validation (incl. bidder-param JSON Schema) | Y | Y | Behaviour differs; see §2b |
| Metrics, status, admin | Y | Y | Admin sets differ; see §3 |
| Default/server request, tmax adjustments, IP/IPv6 masking | Y | Y | |

## 2. PBS-Go vs PBS-Java

### 2a. One-sided features (verified in code)

| Feature | Go | Java | Evidence |
|---|---|---|---|
| Geo lookup (MaxMind) for TCF/activities | – (geo only from the request) | Y | Java `geolocation/MaxMindGeoLocationService.java`; no geolocation in Go outside device-detection modules |
| USNat and US-custom-logic privacy modules (GPP section rules) | – | Y | Java `activity/infrastructure/privacy/usnat`, `uscustomlogic`; Go `privacy/gpp` only has `sid.go` |
| Activity-control GPP conditions | – | Y | docs feature index |
| Request/imp **profiles** (`ext.prebid.profiles`, merge precedence) | – | Y | Java `settings/model/Profile.java` |
| Secondary bidders (`ext.prebid.secondarybidders`) | – | Y | Java `ExchangeService.java` `resolveSecondaryBidders` |
| `ext.prebid.kvps`, `createtids`, request-level `storedauctionresponse` | – | Y | Java `ExtRequestPrebid.java` vs Go `openrtb_ext/request.go` |
| `processed_bidder_response` hook stage | – | Y | Java `hooks/execution/model/Stage.java`; Go `hooks/hookstage/` (has entrypoint, raw/processed auction request, bidder request, raw bidder response, all processed, auction response, exitpoint) |
| Circuit breakers (DB, HTTP, geo) | – | Y | Java `CircuitBreakerSecured*` |
| Application storage in Prebid Cache (`/storage`) | – | Y | docs feature index; PBC `/storage` endpoint |
| Bidder currency filter, hb_env for AMP | – | Y | docs feature index |
| Logging/tracing/cache-invalidation admin endpoints | – | Y | §3 |
| ads.cert 2.0 signing (`ext.prebid.experiment.adscert`) | Y | – | Go `experiment/adscert`; nothing in Java |
| `ext.prebid.macros` | Y | – | Go `openrtb_ext/request.go` |
| Supply-chain ORTB 2.4/2.5 downgrade | Y | – | docs feature index |
| TCF geo-fencing from request fields | Y | (uses geo lookup) | docs feature index |
| Hook modules only in Java | – | confiant-ad-quality, greenbids-real-time-data, live-intent-omni-channel-identity, optable-targeting, pb-request-correction, pb-response-correction, pb-richmedia-filter | `extra/modules/` |
| Hook modules only in Go | scope3/rtd | – | `modules/scope3/rtd` |
| Hook modules in both | ortb2blocking, rule engine, 51Degrees, WURFL | same | |
| Analytics only in one | file logger (Go `analytics/filesystem`) | greenbids, liveintent, log | |
| Adapter catalogue | 409 bidder-info YAMLs (incl. aliases) | 267 bidder-config YAMLs | `static/bidder-info`, `resources/bidder-config` |

**Docs correction.** The docs feature index marks two features as Java-only, but Go has both: custom targeting prefix (`config/account.go` `TargetingPrefix`, `exchange/utils.go`) and preferred media type (`openrtb_ext/preferredmediatype.go`, `prefmtype`). Use the matrix only as a starting list.

### 2b. Behavioral drift (both have the feature, but it behaves differently)

| Area | Go | Java | Source |
|---|---|---|---|
| Bidder-param schema validation | Rejects the whole request with 400 | Drops that bidder | [prebid-core #19](https://github.com/JoelPM/prebid-core/issues/19) |
| Request-level `ext.prebid.bidderparams` | Not merged into imps | Merged into every imp; bidder added to imps that didn't list it | [prebid-core map](https://github.com/JoelPM/prebid-core/issues/1) |
| Bidder-params schemas | 47 drifted files and 36 one-sided ones | | prebid-core map |
| Ill-typed input and member names | Rejects; case-insensitive member names | Coerces | [prebid-core #26](https://github.com/JoelPM/prebid-core/issues/26) |
| Lone UTF-16 surrogates | U+FFFD in typed fields, verbatim in `ext` | Kept | [prebid-core #23](https://github.com/JoelPM/prebid-core/issues/23) |
| Adapter HTTP status handling | The Adapter handles it | The Host handles it | prebid-core map |
| Adapter output | Drift per Adapter (e.g. OpenX `video.ext`, PubMatic no-`ext` bids) | | [prebid-core #2](https://github.com/JoelPM/prebid-core/issues/2), [#8](https://github.com/JoelPM/prebid-core/issues/8) |
| `/openrtb2/video` | Enabled | Returns a deprecation response unless `video.enable-deprecated-endpoint` is set | Go `router/router.go:286`; Java `ApplicationServerConfiguration.java` |
| `/vtrack` | `POST` only, registered only when `vtrack.enabled` | `POST` and `GET` (`GET` reads a cached VAST by `uuid`) | Go `router/router.go:298-301`; Java `GetVtrackHandler.java`, `PostVtrackHandler.java` |
| Stored-request invalidation API | `/storedrequests/openrtb2` and `/storedrequests/amp` on the **main** router | Same paths as admin endpoints, off by default, protected | Go `config/stored_requests.go:206,214`; Java `application.yaml` `admin-endpoints` |
| `/version`, `/currency/rates` | `/version` on both ports; rates on the admin port | Admin endpoints, configurable path/port | Go `router/admin.go`, `router.go:294` |
| Hook config naming | snake_case stages | kebab-case with snake_case aliases | Java `Stage.java` |

The map's rule applies here: neither Host wins. A drift item becomes a Known Difference only when the spec needs that feature.

## 3. External contract inventory

### 3a. PBS HTTP endpoints (inbound)

| Endpoint | Method | Go | Java | Purpose |
|---|---|---|---|---|
| `/openrtb2/auction` | POST | Y | Y | ORTB 2.x auction with `ext.prebid` (the main contract; Prebid.js's `prebidServerBidAdapter` and SDKs call it) |
| `/openrtb2/amp` | GET | Y | Y | AMP RTC: `tag_id` → stored request, returns targeting |
| `/openrtb2/video` | POST | Y | deprecated, off | Long-form/ad pod |
| `/cookie_sync` | POST | Y | Y | Returns sync pixels for bidders lacking a uid |
| `/setuid` | GET | Y | Y | Writes a bidder uid into the `uids` cookie |
| `/getuids` | GET | Y | Y | Reads the `uids` cookie as JSON |
| `/optout` | GET, POST | Y | Y | Opt-out cookie (reCAPTCHA) |
| `/event` | GET | Y | Y | Win/imp events → analytics |
| `/vtrack` | POST (+GET Java) | opt-in | Y | Insert tracking into VAST and cache it |
| `/info/bidders`, `/info/bidders/{name}` | GET | Y | Y | Bidder metadata |
| `/bidders/params` | GET | Y | Y | Bidder params JSON Schemas |
| `/status` | GET | Y | Y | Health |
| `/version` | GET | Y | admin | Build info |
| `/` and `/static/*` | GET | Y | – | Index and static files (Go) |
| Admin: `/currency/rates` | GET | admin port | admin | |
| Admin: `/storedrequests/openrtb2`, `/storedrequests/amp` | POST/DELETE | main port, when configured | admin | Cache invalidation |
| Admin: `/cache/invalidate`, `/logging/httpinteraction`, `/logging/changelevel`, `/pbs-admin/tracelog`, `/collected-metrics` | GET | – | admin | Java ops |
| Admin: `/debug/pprof/*` | GET | admin port | – | Go profiling |
| Metrics (Prometheus etc.) | GET | separate port | separate port | |

Sources: Go `router/router.go:285-318`, `router/admin.go`; Java `model/Endpoint.java`, `handler/**`, `resources/application.yaml` (`admin-endpoints`).

### 3b. Other server contracts

- **`ext.prebid` request/response extension.** This is the de facto API. Common fields: `aliases`, `aliasgvlids`, `bidadjustmentfactors`, `bidadjustments`, `bidderconfig`, `biddercontrols`, `bidderparams`, `cache`, `channel`, `currency`, `data`, `debug`, `events`, `floors`, `integration`, `multibid`, `nosale`, `passthrough`, `returnallbidstatus`, `schains`, `sdk`, `server`, `storedrequest`, `supportdeals`, `targeting`, `trace`, `adservertargeting`, `alternatebiddercodes`, `analytics`. Go-only: `experiment`, `macros`. Java-only: `profiles`, `secondarybidders`, `kvps`, `createtids`, `storedauctionresponse` (request level), `amp`, `bidders`, `auctiontimestamp`. Imp-level `imp.ext.prebid` (`bidder`, `storedrequest`, `storedauctionresponse`, `storedbidresponse`, `options`, `is_rewarded_inventory`, `floors`) and response `ext.prebid` / `seatnonbid` / `ext.debug` / `ext.errors` / `ext.warnings` also count. Sources: Go `openrtb_ext/request.go` `ExtRequestPrebid`; Java `proto/openrtb/ext/request/ExtRequestPrebid.java`.
- **The `uids` cookie format** and the host-cookie / `cookie_family` sync URL macros (`{{gdpr}}`, `{{gpp}}`, `{{redirect_url}}`, …).
- **Prebid Cache**, a separate service PBS calls and creatives read from: `POST /cache`, `GET /cache?uuid=`, Java-only `POST/GET /storage`.
- **Outbound contracts that Operators configure:** stored-request/account HTTP backends (`?req-ids=&imp-ids=`, `?account-ids=`), floors fetch URL, currency rates URL, GVL vendor-list URL, analytics endpoints, and bidder endpoints (via Adapters).
- **Operator config:** Go `pbs.yaml` / env (`PBS_*`) and Java `application.yaml` (Spring). Shapes differ completely, and each also has a per-account config JSON (`account.go` vs `settings/model/Account*`).
- **Hook-module contract:** stage names and payloads (§2b), execution-plan JSON in host and account config.

### 3c. Prebid.js public API (`pbjs` global)

- **Bootstrapping:** `pbjs.que` / `pbjs.cmd` (`push(fn)`), `processQueue`, `version`, `libLoaded`, `adUnits`, `bidderSettings`, `aliasRegistry`. Source: `src/prebid.ts`, `src/prebidGlobal.ts`.
- **Core methods** (`addApiMethod` in `src/prebid.ts`): `requestBids`, `addAdUnits`, `removeAdUnit`, `setConfig`, `mergeConfig`, `readConfig`, `getConfig`, `setBidderConfig`, `mergeBidderConfig`, `aliasBidder`, `registerBidAdapter`, `registerAnalyticsAdapter`, `enableAnalytics`, `onEvent`, `offEvent`, `getEvents`, `renderAd`, `getAdserverTargeting`, `getAdserverTargetingForAdUnitCode`, `getAdserverTargetingForAdUnitCodeStr`, `setTargetingForGPTAsync`, `setTargetingForAst`, `getBidResponses`, `getBidResponsesForAdUnitCode`, `getBidResponseByAdId`, `getNoBids`, `getNoBidsForAdUnitCode`, `getHighestCpmBids`, `getHighestUnusedBidResponseForAdUnitCode`, `getBestBids`, `getAllWinningBids`, `getAllPrebidWinningBids`, `markWinningBidAsUsed`, `triggerBilling`, `triggerUserSyncs`, `removeUserSyncs`, `clearAllAuctions`, `refreshPageViewId`, `getConsentMetadata`.
- **Module-added methods:** `getUserIds`, `getUserIdsAsync`, `getUserIdsAsEids`, `getUserIdsAsEidBySource`, `getEncryptedEidsForSource`, `refreshUserIds`, `registerSignalSources` (userId); `convertCurrency` (currency); `renderBid` (safeRendering); `getStorageUseDisclosures` (storageControl).
- **Config keys (representative):** `bidderTimeout`, `priceGranularity`, `customPriceBucket`, `mediaTypePriceGranularity`, `enableSendAllBids`, `useBidCache`, `deviceAccess`, `userSync`, `ortb2`, `debug`, `maxBid`, `bidderSequence`, `auctionOptions`, `publisherDomain`, `allowPrerendering`, `targetingControls`; plus module keys `s2sConfig`, `consentManagement`, `currency`, `floors`, `realTimeData`, `userSync.userIds`, `multibid`, `schain`, `gptPreAuction`, `shapingRules`, `storageControl`, `bidResponseFilter`, `video`. Source: `src/config.ts` `interface Config`, and module `declare module` augmentations.
- **Ad unit shape:** `code`, `mediaTypes` (`banner`/`video`/`native`/`audio`), `bids[]` (`bidder`, `params`, `ortb2Imp`, …), `ortb2Imp`, `renderer`, `labelAny`/`labelAll`, `ttlBuffer`, `deferBilling`, `sizes` (legacy), `element`, `safeRenderer`. Source: `src/adUnits.ts`.
- **Events** (`src/constants.ts` `EVENTS`): `auctionInit`, `auctionTimeout`, `auctionEnd`, `bidAdjustment`, `bidTimeout`, `bidRequested`, `bidResponse`, `bidAccepted`, `bidRejected`, `noBid`, `bidWon`, `bidderDone`, `bidderError`, `setTargeting`, `beforeRequestBids`, `beforeBidderHttp`, `requestBids`, `adRenderFailed`, `adRenderSucceeded`, `tcf`, `auctionDebug`, `bidViewable`, `bidClickInferred`, `bidClick`, `staleRender`, `expiredRender`, `billableEvent`, `pbsAnalytics`, `beforePbsHttp`, `browserIntervention`, and render-failure reasons.
- **Vendor Module registration contracts:** bid adapter spec (`registerBidder`: `isBidRequestValid`, `buildRequests`, `interpretResponse`, `getUserSyncs`, `onBidWon`, `onTimeout`, …), analytics adapter, ID submodule, RTD submodule, video provider. Source: `src/adapters/bidderFactory.ts`, `libraries/analyticsAdapter`, `modules/userId`, `modules/rtdModule`.
- **Creative ↔ page messaging:** the `postMessage` protocol for cross-origin rendering (`src/secureCreatives.js`) and the Prebid Universal Creative. A shim has to keep this working.
- **Build-time contract:** selecting modules by name (`gulp build --modules=…`) and feature flags (`FEATURES.VIDEO`, `NATIVE`, …).

## 4. Implications for the map

- **Core candidates:** everything in §1a plus the auction handoff (today `prebidServerBidAdapter` → `/openrtb2/auction`). Floors, currency, multibid and schain are opt-in modules in Prebid.js but built in on servers, so the spec has to decide whether "Core" means always-on or Prebid.org-owned and opt-in.
- **Vendor Module kinds:** Prebid.js has four (Adapter, ID, RTD, Analytics) plus video providers. PBS has Adapters, Analytics and generic hook modules, which carry RTD, ID (LiveIntent), ad-quality (Confiant), device detection and Prebid-owned features (ortb2-blocking, request correction). The Vendor Module interface ticket must either map hook modules onto these kinds or add a kind.
- **Server infrastructure** (accounts, stored data, cache, cookie sync, events) has no Browser counterpart. On Edge it needs a storage story.
- **Shim surface:** the PBS shim is mostly `ext.prebid` + `uids` + stored-data formats, because the routes themselves are few and stable. The `pbjs` shim is large but well-typed (`prebid.public.ts`, `Config`, `AdUnitDefinition`).
