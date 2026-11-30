# How Vendor Modules plug into each Host today

Research for [#3](https://github.com/JoelPM/prebid-unified/issues/3) (map: [#1](https://github.com/JoelPM/prebid-unified/issues/1)). Terms follow [`GLOSSARY.md`](../../GLOSSARY.md).

Sources: the local Host clones (Prebid.js `11.55.0-pre`, PBS-Go module `github.com/prebid/prebid-server/v4`, PBS-Java `extra/modules` as of 2026-11-30) and docs.prebid.org. Paths below are relative to each clone. Adapter internals are [prebid-core](https://github.com/JoelPM/prebid-core)'s prior art and are only summarised here.

## Answer in brief

- **Prebid.js has a typed interface per Vendor Module kind** (bidder spec, RTD spec, ID spec, analytics adapter), each driven by a Prebid-owned framework module. Underneath sits one generic mechanism, `fun-hooks`: any Core function declared with `hook()` can be wrapped `before`/`after` with a numeric priority. Hooks are used mainly by Prebid-owned optional modules; only 4 Vendor Modules hook Core directly.
- **PBS has typed interfaces for only two kinds, Adapters and Analytics.** There is no RTD or ID kind on the server: such Vendors ship a *general module* that implements hooks at fixed, named stages (8 in Go, 9 in Java). The Operator wires these up in an execution plan with groups, ordering and timeouts.
- **What a module may touch** is enforced only partly. Prebid.js has no isolation (modules import `src/` freely); activity controls gate storage, scripts, analytics and FPD/EID enrichment, and bidders get redacted copies. PBS-Go Core scrubs hook payloads for `transmitUfpd`/`transmitPreciseGeo` before calling a hook; PBS-Java passes the whole `AuctionContext` and leaves activity checks to each module. The rest is policy (docs.prebid.org Module Rules), enforced by review.
- **Classification:** in Prebid.js about 750 of 801 build units are Vendor Modules (Adapters, RTD, ID, Analytics, video providers). About 40 are Prebid-owned but opt-in, and ~10 are Prebid-owned code shaped like a Vendor Module or Vendor code outside the four kinds. In PBS, nearly all Adapters and the few analytics modules are Vendor Modules. Hook modules split about evenly between Vendor-owned (3 Go / 6 Java) and Prebid-owned opt-in (2 Go / 5 Java). The largest ambiguity is the glossary itself: **Prebid-owned but opt-in** code fits neither "Core" (every deployment includes it) nor "Vendor Module" (a Vendor owns it).

## 1. Prebid.js

### 1.1 The common mechanism: build units and `fun-hooks`

- Every module is a build unit in `modules/` that the Operator picks with `gulp build --modules=...`. Modules register themselves when they are loaded.
- `src/hook.ts` wraps [`fun-hooks`](https://github.com/snapwich/fun-hooks). `hook('sync'|'async', fn, name)` makes a Core function hookable. Any module can then call `.before(hookFn, priority)` / `.after(...)`. A before-hook receives `next` and the arguments; it can change the arguments, call `next.bail(result)` to short-circuit, or hold the call (async hooks). Hooks queue until `hook.ready()`.
- `module(name, install)` / `submodule(name, ...)` in `src/hook.ts` is how a framework module (e.g. `rtdModule`, `userId`) collects its vendor submodules. In source: 66 `submodule('userId', …)`, 44 literal `submodule('realTimeData', …)` (others use a constant), 3 `submodule('video', …)`, 2 `firstPartyData`, 1 `genericAnalytics`.
- About 30 Core functions are hookable. Grouped by auction phase (from `grep "hook('sync'|'async'"` across `src/`):

| Phase | Hookable Core functions |
|---|---|
| Request entry | `requestBids` (delegate in `src/prebid.ts`), `startAuction`, `checkAdUnitSetup`, `setupAdUnitMediaTypes`, `beforeInitAuction`, `enrichFPD`, `normalizeFPD`, `buildActivityParams` |
| Bidder requests | `adapterManager.makeBidRequests`, `partitionBidders`, `filterBidsForAdUnit`, `processBidderRequests` (`src/adapters/bidderFactory.ts`), `processPBSRequest` (`modules/prebidServerBidAdapter`) |
| Bid responses | `addBidResponse`, `addBidderRequests`, `responsesReady`, `bidsBackCallback`, `callPrebidCache`, `updateVast`, `registerSyncInner` |
| Targeting | `getHighestCpmBidsFromBidPool`, `setTargetingForGPT`, `targetingDone`, `getPPID` |
| Rendering | `getRenderingData`, `doRender`, `markWinningBid`, `isRendererAllowed`, `getCreativeDefaultRendererSource`, `isMessageAllowed` |
| Other | `discloseStorageUse`, `callDataDeletionRequest`, `videoBidRequiresRenderer`, `checkAudioBidSetup`, `enableAnalyticsCb` |

- **Who hooks:** mostly Prebid-owned optional modules: `consentManagement*`, `currency`, `priceFloors`, `userId`, `rtdModule`, `fpdModule`, `multibid`, `dchain`, `dsaControl`, `schain`, `sizeMappingV2`, `gptPreAuction`, `s2sTesting`, `rules`, `bidResponseFilter`, `videoModule` and others. **Only four Vendor Modules hook Core directly:** `raveltechRtdProvider` (`processBidderRequests.before`), `transfonSecurityRtdProvider` (`startAuction.before`, `makeBidRequests.before/after`), `encypherRtdProvider` (`startAuction.before` at priorities 21/19, around RTD) and `magniteAnalyticsAdapter` (`callPrebidCache.before`). So hooks are effectively the Core-extension API, and the four typed specs are the Vendor API.
- Hooks have no timeout and no payload isolation. A hook changes live objects. Ordering is only the numeric priority; e.g. `userId` uses 100 so it runs "before dataController / rtd" (`modules/userId/index.ts:1028`).

### 1.2 Adapter (bidder spec)

*Prior art: prebid-core covers this in depth; summary only.*

- Interface: `BidderSpec` in `src/adapters/bidderFactory.ts`: `code`, `aliases`, `gvlid`, `supportedMediaTypes`, `isBidRequestValid`, `buildRequests`, `interpretResponse`, `getUserSyncs`, and the event callbacks `onBidWon`, `onBidBillable`, `onBidderError`, `onBidViewable`, `onSetTargeting`, `onAdRenderSucceeded`, `onTimeout`, `onDataDeletionRequest`. Registered with `registerBidder(spec)`.
- Lifecycle: per auction, Core partitions bidders into client vs S2S. It builds a `BidderRequest` per bidder, filters with `isBidRequestValid`, calls `buildRequests`, sends the requests itself (`ajax`), calls `interpretResponse` per response, then sends each bid through the hookable `addBidResponse`. User syncs come from `getUserSyncs` and are gated by the `syncUser` activity.
- May touch: its own params and a **redacted** copy of the ORTB request. `adapterManager.makeBidRequests` applies `redactor` per bidder for `transmitUfpd`/`transmitEids`/`transmitPreciseGeo`/`transmitTid` (`src/adapterManager.ts:580-650`). In practice, adapters import much more of `src/`. Across 543 adapter files: `config` 126, `storageManager` 101, `ajax` 73, `adapterManager` 30, `prebidGlobal` 12. The `prebidGlobal` imports break the Module Rule "must not … obtain a pointer to the global PBJS object". None import `src/events` (that rule holds).

### 1.3 RTD Module

- Interface: `RtdProviderSpec` in `modules/rtdModule/spec.ts`:
  - `name`, `gvlid`, `init(config, consent) => boolean`
  - `getBidRequestData(reqBidsConfigObj, callback, config, consent, timeout)`
  - `getTargetingData(adUnitCodes, config, consent, auction)`
  - `onDataDeletionRequest`, and optional event handlers `onAuctionInitEvent`, `onAuctionEndEvent`, `onBidRequestEvent`, `onBidResponseEvent`, `onBidAcceptedEvent`
  - Registered with `submodule('realTimeData', spec)`.
- Lifecycle: `init` runs when the Operator's `realTimeData` config is set; returning `false` drops the provider. `rtdModule` puts a hook on `startAuction.before` and calls every provider's `getBidRequestData`. When `auctionDelay > 0`, it waits for providers marked `waitForIt` up to that delay (`modules/rtdModule/index.ts:211-228`). `getTargetingData` runs when targeting is set; event handlers follow the event bus.
- May touch: the request's `adUnits` and `ortb2Fragments` (global and per-bidder FPD). `ortb2Fragments` is wrapped in `guardOrtb2Fragments` (`libraries/objectGuard/ortbGuard.js`), which **undoes** writes to user FPD/EIDs when `enrichUfpd`/`enrichEids` is denied for that `rtd` component. It can also return ad-server targeting per ad unit. Storage goes through `getStorageManager({moduleType:'rtd'})` (`accessDevice` activity). Scripts go through `adloader` (`loadExternalScript` activity; 28 of 71 RTD providers import it). Policy: an RTD Module must not bid or inject IDs, and should share data with all bidders (Module Rules).

### 1.4 ID Module

- Interface: `IdProviderSpec` in `modules/userId/spec.ts`: `name`, `aliasName`, `gvlid`, `getId(config, consent, storedId, handle)` returning `{id}` or `{callback}`, `extendId`, `decode(id, config)`, `eids` (how decoded IDs map to ORTB `user.eids`), `domainOverride`, `onDataDeletionRequest`. Registered with `submodule('userId', spec)`.
- Lifecycle: the `userId` framework, not the ID Module, owns storage, expiry and refresh. For each configured ID it calls `getId` when nothing is stored, the stored value expired, consent changed or the Operator asked for a refresh, and `extendId` otherwise. `decode` runs whenever a value is available. Async callbacks run after `syncDelay`, or before the auction within `auctionDelay` (`modules/userId/index.ts`). The framework's `startAuction.before` hook (priority 100) injects the EIDs into `ortb2Fragments`. It is gated by `enrichEids` per ID; bidder-level `transmitEids` gates delivery to each bidder.
- May touch: storage only through its handle (`accessDevice` activity under `moduleType:'userId'`), its own network calls, and the decoded ID it returns. It never writes the request directly. Policy: no page data beyond approved ID data, no analytics, neutral to all bidders.

### 1.5 Analytics Module

- Interface: `AnalyticsAdapter({url, analyticsType, global, handler})` from `libraries/analyticsAdapter/AnalyticsAdapter.ts` returns an object with `track({eventType, args})`, `enableAnalytics(config)`, `disableAnalytics()` and optional `onPageHide`. Registered with `adapterManager.registerAnalyticsAdapter({adapter, code, gvlid})`.
- Lifecycle: the Operator calls `pbjs.enableAnalytics([{provider, options}])`, which the `reportAnalytics` activity can block. The base adapter subscribes to the Core event bus (default: all events, filtered by `includeEvents`/`excludeEvents`) and applies `sampling`. It replays queued events and debounces calls to `track`.
- May touch: read-only event payloads (these include full bid and request objects), its own network calls, and storage via `getStorageManager({moduleType:'analytics'})`. In practice all 68 import `adapterManager` and 16 import `prebidGlobal`, and one (Magnite) hooks `callPrebidCache`. Policy: an Analytics Module must not bid or supply auction params, and must be bidder-neutral.

### 1.6 Kinds the glossary does not name yet

- **Video provider** (`submodule('video', …)` under `videoModule`): `jwplayerVideoProvider`, `videojsVideoProvider`, `adplayerproVideoProvider`. These are player integrations.
- **Ad-server video** (`registerVideoSupport` in `src/adServerManager.js`): `gamAdServerVideo` (Prebid-owned, Google-specific), `adlooxAdServerVideo`, `targetVideoAdServerVideo`.
- **Vendor libraries**: 73 of 114 `libraries/` entries are per-Vendor shared helpers (`magniteUtils`, `uid2IdSystemShared`, `intentIqUtils`…). They are Vendor code that sits outside `modules/`.

## 2. Prebid Server (Go and Java)

### 2.1 Adapter

*Prior art; summary only.* PBS-Go `adapters.Bidder` has `MakeRequests(request, reqInfo)` and `MakeBids(internalRequest, externalRequest, response)` (`adapters/bidder.go`). PBS-Java `Bidder<T>` has `makeHttpRequests(BidRequest)` and `makeBids(BidderCall, BidRequest)` (`src/main/java/org/prebid/server/bidder/Bidder.java`). Each is declared in YAML: `static/bidder-info/*.yaml` (Go, 409 files of which 124 `aliasOf`) or `src/main/resources/bidder-config/*.yaml` (Java, 267 files). User sync is configured in the same YAML, not in code. Core validates params against `static/bidder-params/*.json`, splits the request per bidder, applies privacy scrubbing and sends the HTTP calls. An Adapter sees only its own per-bidder ORTB request.

### 2.2 General modules (where RTD and ID Vendors go)

PBS has **no RTD or ID module kind**. docs.prebid.org lists two server module types ([PBS Modules](https://docs.prebid.org/prebid-server/pbs-modules/index.html)):

- **general modules**, which "plug into various stages … and can affect any part of the request or response";
- **privacy modules**, which plug into Activity Controls (Java only: `usnat`, `uscustomlogic` under `src/main/java/org/prebid/server/activity/infrastructure/privacy`).

Server-side user IDs arrive in `user.eids` from the client. Core applies `eidpermissions` and the `transmitEids` activity. Cookie sync and `/setuid` belong to the Adapter's YAML. A Vendor that wants to enrich IDs server-side does it as a general module (Java `live-intent-omni-channel-identity`, `optable-targeting`).

**Stages** (Go `hooks/plan.go`, Java `hooks/execution/model/Stage.java`):

| Stage | Payload (Go / Java) | Rejectable (Go) | Go | Java |
|---|---|---|---|---|
| entrypoint | raw `http.Request` + body | yes | yes | yes |
| raw_auction_request | ORTB `BidRequest` before enrichment | yes | yes | yes |
| processed_auction_request | `RequestWrapper` / `BidRequest` after stored requests and Core enrichment | yes | yes | yes |
| bidder_request | per-bidder request; runs in parallel per bidder | yes | yes | yes |
| raw_bidder_response | `BidderResponse` / `List<BidderBid>` | yes | yes | yes |
| processed_bidder_response | bids after Core validation, per bidder | n/a | **no** | yes |
| all_processed_bid_responses | all seat bids | no | yes | yes |
| auction_response | final `BidResponse` | no | yes | yes |
| exitpoint | response + `ResponseWriter` (Go) / headers + body (Java) | no | yes | yes |

**Interface:**

- **Go:** one interface per stage, e.g. `HandleBidderRequestHook(ctx, ModuleInvocationContext, BidderRequestPayload) (HookResult[...], error)` (`hooks/hookstage/*.go`).
  - `ModuleInvocationContext` carries `AccountID`, `AccountConfig` (the module's account-level JSON), `Endpoint`, `ModuleContext` (state the module passes to itself across stages) and `HookImplCode`.
  - `HookResult` returns `Reject`+`NbrCode`, a `ChangeSet` of deferred mutations that Core applies, errors/warnings/debug, `AnalyticsTags` and `ModuleContext`.
  - Modules are built at startup from `modules/builder.go` (generated from the directory layout `modules/<vendor>/<module>`). Each gets its init config and `moduledeps.ModuleDeps{HTTPClient, RateConvertor, Geoscope}`.
- **Java:** `Module { code(); hooks(); }`; `Hook<PAYLOAD, CONTEXT> { Future<InvocationResult> call(payload, context); code(); }` (`src/main/java/org/prebid/server/hooks/v1`).
  - `InvocationResult` has `status`, `action` (`no_action | update | reject | no_invocation`), `payloadUpdate` (a function over the payload), `rejections`, errors/warnings/debug, `moduleContext` and `analyticsTags`.
  - The context is `AuctionInvocationContext { auctionContext(); moduleContext(); debugEnabled(); accountConfig(); timeout(); endpoint(); }`, plus `bidder()` at bidder stages. Note that `auctionContext()` hands the module the **entire internal `AuctionContext`**.
  - Modules are Spring `@Configuration` classes behind `@ConditionalOnProperty("hooks.<code>.enabled")` in `extra/modules/*`.

**Lifecycle:** the Operator compiles modules in and defines a `host-execution-plan` and/or account `execution-plan`. The plan is keyed endpoint → stage → **groups**. Hooks within a group run in parallel. Groups run in sequence, and each group has a millisecond `timeout`. Go has every module compiled in and switches them on by config. Java builds them via `extra/pom.xml`; the docs call this "all-or-nothing from a code perspective".

**May touch:** by design, anything in the stage payload ("can affect any part of the request or response"). Limits:

- **Go Core** scrubs a copy of request payloads before every hook when `transmitUfpd` or `transmitPreciseGeo` is denied for that module (`handleModuleActivities`, `hooks/hookexecution/execution.go:331`).
- **Java** has no such central step. Modules call `auctionContext.getActivityInfrastructure().isAllowed(...)` themselves (e.g. `optable-targeting`, `confiant-ad-quality`, `live-intent-omni-channel-identity`).
- **Policy** ([add-a-module](https://docs.prebid.org/prebid-server/developers/add-a-module.html), [Module Rules](https://docs.prebid.org/dev-docs/module-rules.html)): modules cannot create bids, must obey privacy activities (`enrichUfpd` to add user data, `transmitUfpd`/`transmitPreciseGeo` to forward the request), and must use Core's HTTP client.

### 2.3 Analytics Module

- **Go:** `analytics.Module` (`analytics/core.go`) has `LogAuctionObject`, `LogVideoObject`, `LogCookieSyncObject`, `LogSetUIDObject`, `LogAmpObject`, `LogNotificationEventObject` and `Shutdown`. Modules are hard-wired in `analytics/build/build.go` (`filesystem`, `pubstack`, `agma`) and enabled by host config. Core checks `reportAnalytics` per module and scrubs UFPD/geo before logging when those activities are denied (`build.go:126-147`).
- **Java:** `AnalyticsReporter.processEvent(event)` (non-blocking, on the Vert.x event loop) plus a vendor ID for TCF. Implementations live in Core's own tree (`src/main/java/org/prebid/server/analytics/reporter/{agma,greenbids,liveintent,pubstack,log}`) and are switched on by `analytics.<name>.enabled`. `AnalyticsReporterDelegator` applies activity checks.
- Hook modules reach analytics only through **Analytics Tags** in the hook result, which are attached to the auction object that Analytics Modules receive.

## 3. Prebid.js hooks vs PBS stages

| PBS stage | Closest Prebid.js hook point(s) | Notes |
|---|---|---|
| entrypoint | `requestBids` delegate | Prebid.js has no raw HTTP; the entry is a JS call. |
| raw_auction_request | `requestBids.before` (consent modules, currency, floors), `checkAdUnitSetup` | |
| processed_auction_request | `startAuction.before` (userId p100, rtdModule, dataController), `enrichFPD`, `beforeInitAuction` | RTD and ID frameworks live here, as Go's `scope3/rtd` and Java's `optable`/`greenbids`/`liveintent` do. |
| bidder_request | `makeBidRequests.after`, `processBidderRequests.before`, `filterBidsForAdUnit` | |
| raw_bidder_response | none (inside `bidderFactory`, between `interpretResponse` calls) | Only the Adapter sees the raw response in Prebid.js. |
| processed_bidder_response (Java) | `addBidResponse.before` (currency, floors, multibid, dchain, dsaControl, bidResponseFilter) | Per bid in Prebid.js, per bidder in PBS-Java. |
| all_processed_bid_responses | `responsesReady`, `bidsBackCallback` | |
| auction_response | `getHighestCpmBidsFromBidPool`, `targetingDone`, `setTargetingForGPT` | |
| exitpoint | none | Browser-only rendering hooks (`getRenderingData`, `doRender`, `markWinningBid`) have no server stage. |

Structural differences:

1. **Granularity.** Prebid.js hooks are about 30 ad-hoc Core functions, typed per function. PBS stages are a fixed pipeline with typed payloads.
2. **Who orders hooks.** Prebid.js: the module author, via a numeric priority. PBS: the Operator, via the execution plan (per host and per account).
3. **Timeouts.** PBS limits each group. Prebid.js has only `auctionDelay` for the RTD and ID frameworks.
4. **Mutation.** Prebid.js mutates live objects. PBS returns a change set (Go) or payload update (Java) that Core applies, with explicit reject and NBR.
5. **Cross-stage state.** Prebid.js uses closures and module globals. PBS has `ModuleContext`.
6. **Per-account activation.** Only PBS has it. In Prebid.js the Operator is one publisher, so the build is the activation.

## 4. Classification: Core / Vendor Module / ambiguous

"Core" follows the glossary (Prebid.org owns it and every deployment includes it). Ownership is inferred from module names, docs and maintainer fields, not audited per module.

### 4.1 Prebid.js `modules/` (801 build units, counting `.d.ts` and directories once)

| Category | Count | Classification | Examples |
|---|---|---|---|
| Bid adapters (`*BidAdapter`) | 545 | Vendor Module (Adapter), except `prebidServerBidAdapter` | `appnexusBidAdapter`, `rubiconBidAdapter`, `openxBidAdapter` |
| RTD providers (`*RtdProvider`) | 71 | Vendor Module (RTD), except a few Prebid- or community-owned | `permutiveRtdProvider`, `iasRtdProvider`; ambiguous: `timeoutRtdProvider`, `geolocationRtdProvider`, `chromeAiRtdProvider` |
| ID systems (`*IdSystem`) | 67 | Vendor Module (ID), except Prebid-owned IDs | `id5IdSystem`, `uid2IdSystem`; ambiguous: `sharedIdSystem`, `pubProvidedIdSystem` |
| Analytics (`*AnalyticsAdapter`) | 68 | Vendor Module (Analytics), except generic | `pubmaticAnalyticsAdapter`, `magniteAnalyticsAdapter`; ambiguous: `genericAnalyticsAdapter` |
| Video providers | 3 | Vendor code with no glossary kind | `jwplayerVideoProvider`, `adplayerproVideoProvider`; `videojsVideoProvider` is maintained by the Prebid Video Task Force |
| Frameworks for Vendor kinds | 4 | Core (whenever that kind is used) | `rtdModule`, `userId`, `videoModule`, `fpdModule` |
| Privacy and consent | 11 | Prebid-owned, opt-in: ambiguous ("Core feature, optional build") | `consentManagementTcf/Gpp/Usp/Gcm`, `tcfControl`, `gppControl_usnat/usstates`, `gcmControl`, `allowActivities`, `storageControl`, `dsaControl` |
| Auction and monetisation features | ~15 | Prebid-owned, opt-in: ambiguous | `currency`, `priceFloors`, `multibid`, `schain`, `dchain`, `bidResponseFilter`, `sizeMapping`, `sizeMappingV2`, `rules`, `dataControllerModule`, `previousAuctionInfo`, `s2sTesting`, `prebidServerBidAdapter` |
| Rendering, ad-server and measurement | ~12 | Prebid-owned, opt-in: ambiguous | `gptPreAuction`, `gamAdServerVideo`, `nativeRendering`, `safeRendering`, `bidViewability`, `bidViewabilityIO`, `instreamTracking`, `bidClickTracking`, `validationFpdModule`, `topicsFpdModule`, `enrichmentLiftMeasurement`, `idImportLibrary` |
| Dev tooling | 3 | Core-adjacent tooling | `debugging`, `devtoolsMcp`, `_moduleMetadata` |
| Non-Prebid code outside the four kinds | ~4 | Vendor Module of an unnamed kind | `adlooxAdServerVideo`, `targetVideoAdServerVideo`, `seenthisBrandStories`, `adChoices` (maintained by aboutads.info) |

Plus `src/` (auction, adapterManager, targeting, events, activities, storageManager, ORTB conversion and so on) is unambiguously **Core**. 73 per-Vendor helpers in `libraries/` are Vendor code.

### 4.2 PBS-Go

| Category | Count | Classification | Examples |
|---|---|---|---|
| Adapters | 285 bidders (409 YAML incl. 124 aliases) | Vendor Module | `adapters/appnexus`, `adapters/rubicon` |
| Analytics | 3 | 2 Vendor (`agma`, `pubstack`), 1 Core-ish (`filesystem`) | `analytics/build/build.go` |
| General modules, Vendor-owned | 3 | Vendor Module (RTD-like) | `fiftyonedegrees/devicedetection`, `scientiamobile/wurfl_devicedetection`, `scope3/rtd` |
| General modules, Prebid-owned | 2 | ambiguous (opt-in) | `prebid/ortb2blocking`, `prebid/rulesengine` |
| Everything else in the repo | n/a | Core, much of it opt-in by config | `exchange`, `floors`, `currency`, `privacy`, `usersync`, `stored_requests`, `prebid_cache_client` |

### 4.3 PBS-Java

| Category | Count | Classification | Examples |
|---|---|---|---|
| Adapters | ~280 bidder packages, 267 bidder-config YAML | Vendor Module | `bidder/rubicon`, `bidder/openx` |
| Analytics | 5 | 4 Vendor (`agma`, `greenbids`, `liveintent`, `pubstack`), 1 Core (`log`) | `analytics/reporter/*` |
| General modules, Vendor-owned | 6 | Vendor Module (RTD/ID/quality-like) | `confiant-ad-quality`, `fiftyone-devicedetection`, `greenbids-real-time-data`, `live-intent-omni-channel-identity`, `optable-targeting`, `wurfl-devicedetection` |
| General modules, Prebid-owned (`pb-*`) | 5 | ambiguous (opt-in) | `pb-ortb2-blocking`, `pb-request-correction`, `pb-response-correction`, `pb-richmedia-filter`, `pb-rule-engine` |
| Privacy modules | 2 | ambiguous (opt-in, Prebid-owned) | `usnat`, `uscustomlogic` |

The docs.prebid.org module table is out of date. It omits Go's `scope3/rtd` and `rulesengine` and Java's `live-intent-omni-channel-identity` and `pb-rule-engine`.

### 4.4 Ambiguities worth a decision

1. **Prebid-owned but opt-in** (about 40 Prebid.js units, 2 Go and 7 Java modules) needs its own glossary term, or "Core" needs to allow optional Core features. Today's code doesn't settle it: `currency` and `priceFloors` are opt-in modules in Prebid.js but always present (config-gated) in PBS.
2. **Vendor-specific Prebid-owned code**: `gamAdServerVideo`, `gptPreAuction` (Google) and `videojsVideoProvider`.
3. **Kinds missing from the glossary**: video provider, ad-server video, device detection and ad-quality scanning (Confiant), and privacy modules. Server-side, RTD and ID are not distinct kinds at all; they are general hook modules.
4. **Vendor code inside Core trees**: PBS analytics reporters, per-Vendor `libraries/` in Prebid.js, and bidder YAML that carries usersync config.
5. **Vendor Modules that hook Core directly** (4 in Prebid.js) and Java hooks that receive the full `AuctionContext`. These are the cases a narrower Vendor Module interface would have to cover or forbid.
