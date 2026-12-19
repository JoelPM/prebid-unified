# Host test fixtures: what exists, in what format, how replayable

Research for [#23](https://github.com/JoelPM/prebid-unified/issues/23). Facts only, to inform the parity harness design; no harness design here.

Sources: the read-only Host clones in this workspace, at these commits:

| Host | Clone | Commit |
|---|---|---|
| Prebid.js | `Prebid.js/` | `c5304743b` (2026-11-30) |
| PBS-Go | `prebid-server/` | `0f7916bfd` (2026-11-19) |
| PBS-Java | `prebid-server-java/` | `59b06c91c` (2026-11-30) |

All counts below come from `find`/`grep` over those trees and are approximate where noted. Paths are relative to each clone's root.

## Summary

| Host | Fixture kind | Count | Declarative? | Unit under test | Replayability against another implementation |
|---|---|---|---|---|---|
| PBS-Go | Adapter JSON tests (`adapters/*/*test/{exemplary,supplemental,amp,video,videosupplemental}/*.json`) | 3,665 files across 282 Adapters | Yes (JSON), plus a small Go harness per Adapter to build it with config | One Adapter's `MakeRequests` + `MakeBids` | High for the request/response bodies; error strings are Go-specific |
| PBS-Go | Endpoint JSON tests (`endpoints/openrtb2/sample-requests/**`) | 251 files | Mostly (JSON + `config` block); hooks cases inject Go hook plans | Whole `/openrtb2/auction` or `/openrtb2/amp` handler with mock bidders | Medium: config keys are PBS-Go's, mock bidders are synthetic |
| PBS-Go | Exchange JSON tests (`exchange/exchangetest/*.json` and siblings) | ~130 files | JSON, but schema mirrors Go-internal types | The exchange (auction core) with Adapters stubbed at the typed-bid level | Low–medium: inputs/outputs bypass HTTP and use PBS-Go internal shapes |
| PBS-Go | Other JSON test data (first-party data, hooks, stored requests) | ~90 files | JSON | Single Go packages | Low |
| PBS-Java | Integration tests (`src/test/java/org/prebid/server/it/*Test.java` + `src/test/resources/org/prebid/server/it/**`) | 349 test classes, 407 `@Test`s, 1,589 resource files | Request/response JSON is declarative; WireMock stubbing and assertions are Java | Whole PBS-Java app in-process, bidders mocked by WireMock | Medium–high: full auction request → bidder HTTP request → auction response, but expected outputs carry PBS-Java-specific fields and placeholders |
| PBS-Java | Functional tests (`src/test/groovy/org/prebid/server/functional/**`) | 110 Spock specs, ~1,741 feature methods | No (Groovy code, typed model builders) | PBS-Java Docker image, black-box over HTTP | Architecturally the most replayable (black-box), but scenarios are code and config is PBS-Java property keys |
| PBS-Java | Unit tests (`src/test/java/**`, `extra/modules/*/src/test`) | 918 test classes, ~8,975 `@Test`s (284 bidder test classes, ~4,638 `@Test`s) | No (JUnit + AssertJ + Mockito) | Single Java classes | Low |
| Prebid.js | Unit specs (`test/spec/**/*_spec.js`) | 970 spec files, ~27,376 `it(` | No (Mocha/Chai/Sinon in JS) | Modules and core, in-browser via Vitest | Low as data; inputs are Prebid.js-internal objects inlined in code |
| Prebid.js | E2E (`test/spec/e2e/**`, `test/pages/*.html`, `test/fake-server/fixtures/**`) | 10 e2e specs, 11 pages, 25 fixture files (pairs for 2 bidders) | Fake-server request/response pairs are JSON; tests are WebdriverIO code | Built Prebid.js in a real browser against a fake bidder server | Low coverage; pairs are replayable but there are few |

## PBS-Go

### 1. Adapter JSON tests (the largest declarative corpus)

- **Location and count.** `adapters/<bidder>/<bidder>test/<dir>/*.json`. 3,665 JSON files: 1,488 in `exemplary/`, 2,140 in `supplemental/`, 15 `video/`, 11 `videosupplemental/`, 8 `amp/`, 3 in a `race/` dir (not read by the runner). 282 Adapter directories have a `*test` dir and 282 `*_test.go` files call `RunJSONBidderTest` (`grep -l RunJSONBidderTest adapters/*/*_test.go`). `adapters/` has 290 entries in total.
- **Runner.** `adapters/adapterstest/test_json.go`: `RunJSONBidderTest` walks the dir; only the five dirs in `supportedDirs` are run. `exemplary` and `video` files must not expect errors (`allowErrors := base != "exemplary" && base != "video"`).
- **Schema** (`testSpec` in `adapters/adapterstest/test_json.go`):

  ```
  {
    "mockBidRequest": <openrtb2.BidRequest>,           // input, post-PBS-core (imp.ext.bidder already isolated)
    "httpCalls": [ {
      "expectedRequest": { "uri", "body", "headers"?, "impIDs" },
      "mockResponse":    { "status", "body", "headers"? }
    } ],
    "expectedBidResponses": [ { "currency", "bids": [ { "bid": <openrtb2.Bid>, "type", "seat", "video"? } ], "fledgeauctionconfigs"? } ],
    "expectedMakeRequestsErrors": [ { "value", "comparison": "literal"|"regex"|"startswith" } ],
    "expectedMakeBidsErrors":     [ ... ]
  }
  ```

  Representative: `adapters/appnexus/appnexustest/exemplary/simple-banner.json`.
- **Assertions.** URI by string equality; body and headers by structural JSON diff (`gojsondiff`, `diffJson`); `impIDs` required and compared order-insensitively; bids compared as marshalled `openrtb2.Bid` JSON plus `type`/`seat`; error counts and messages by literal/regex/prefix (`assertErrorList`). Headers are only asserted when the fixture lists them (948 files mention `"headers"`).
- **Feature coverage.** One Adapter's request translation and response parsing only: no auction, privacy enforcement, currency (except custom rates in `ext.prebid.currency` which `getTestExtraRequestInfo` wires in), targeting or caching. Rough content counts (files that mention the key anywhere, so request and response both count): `"banner"` 2,505, `"video"` 914, `"native"` 346, `"audio"` 86; `"site"` 1,841, `"app"` 1,021, `"dooh"` 4; `bidfloor` 535; `gdpr`/`gpp`/`us_privacy` 296; `schain` 49; `eids` 41.
- **Coupling to PBS-Go internals.**
  - Each Adapter's `_test.go` builds the Adapter with Go config (`config.Adapter{Endpoint: ...}`, `config.Server{ExternalUrl, GvlID, DataCenter}`) and sometimes swaps in fakes, e.g. `adapters/appnexus/appnexus_test.go` sets `randomGenerator = FakeRandomNumberGenerator{Number: 10}`. The endpoint URL and any extra info the fixture expects live in Go code, not the JSON.
  - Input is the per-bidder request PBS-Go core hands an Adapter (`imp[].ext.bidder` holds the bidder's params), not what a client sends.
  - 1,549 files expect errors; error `value`s are PBS-Go error strings, and 272 of them include Go/jsoniter JSON-decoder messages (e.g. `cannot unmarshal`, `expect { or n, but found`).
  - `type` uses PBS-Go `BidType` strings; `video` uses `openrtb_ext.ExtBidPrebidVideo`.

### 2. Endpoint JSON tests

- **Location and count.** `endpoints/openrtb2/sample-requests/**`: 251 JSON files in 17 top-level groups — `invalid-whole` 76, `valid-whole` 53 (21 `exemplary`, 28 `supplementary`, 4 top-level), `invalid-native` 31, `amp` 14, `currency-conversion` 14, `hooks` 14, `valid-native` 12, `video` 9, `account-required` 5, `adservertargeting` 5, `aliased` 4, `bidadjustments` 4, `invalid-stored` 4, `disabled` 3, `account-malformed`, `alternate-bidder-code`, `blocked` 1 each.
- **Schema** (`testCase`, `endpoints/openrtb2/test_utils.go`): `description`, `config` (`accountRequired`, `aliases`, `blockedApps`, `disabledAdapters`, `currencyRates`, `mockBidders[{bidderName,currency,price,dealid,seat}]`, `realParamsValidator`, `bidderInfoOverrides`, `preferredmediatype`), `mockBidRequest`, `query`, `expectedValidatedBidRequest`, `expectedMockBidderRequests`, `expectedReturnCode`, `expectedErrorMessage`, `expectedBidResponse`, and for AMP `mockAmpStoredRequest`, `mockAmpStoredResponse`, `expectedAmpResponse`. Representative: `endpoints/openrtb2/sample-requests/currency-conversion/custom-rates/valid/*.json`.
- **Coverage.** Request validation (including native validation), AMP, currency conversion, aliasing, account requirement/blocking, ad server targeting, bid adjustments, stored-request errors, hooks rejection paths.
- **Coupling.** Bidders are replaced by `mockAdapter` + `mockBidderHandler` (`test_utils.go` ~L963–1070), which return one synthetic bid per request (`ID: <bidder>-bid`, configured price) rather than a real Adapter's parse. `config` keys are PBS-Go test knobs, not a public config format. The `hooks/` cases only work with a Go `planBuilder` injected per case in code (e.g. `endpoints/openrtb2/amp_auction_test.go` ~L2225 uses `mockPlanBuilder{entrypointPlan: ...mockRejectionHook...}`). Response comparison is partial and order-insensitive by seat (`assertBidResponseEqual`, `endpoints/openrtb2/auction_test.go` ~L282); errors compared via `expectedErrorMessage` strings.

### 3. Exchange JSON tests

- **Location and count.** `exchange/exchangetest/` 101 files; plus `exchange/cachetest` 19, `impcustomcachekeytest` 4, `eventscachetest` 4, `customcachekeytest` 4, `exchange/test/category-mapping/**` 2.
- **Coverage** (from `exchange/exchangetest/` names): activities/tid, aliases, alternate bidder codes, bid response validation, bid adjustment factors, CCPA, GDPR by geo, LMT, DSA, EID permissions, events, extra/multi bids, first-party data, fledge, floors enforcement, debug log, passthrough, schain, targeting (with cache, deals, mobile), tmax, price granularity, bid ID generation.
- **Schema** (`exchangeSpec`, `exchange/exchange_test.go` ~L5498): `incomingRequest{ortbRequest, usersyncs}`, `outgoingRequests{<bidder>: {expectRequest{ortbRequest, bidAdjustments}, mockResponse{pbsSeatBids[{pbsBids[{ortbBid, bidType, bidVideo, bidMeta}], seat, currency}], errors, httpCalls}}}`, `response{bids, error}`, plus ~20 flat flags (`gdpr_enforced`, `floors_enabled`, `enforceCcpa`, `events_enabled`, `host_bid_validations`, `accountPrivacy`, `multiBid`, `ortbversion`, ...). Representative: `exchange/exchangetest/tmax.json`.
- **Coupling.** High. Mock responses are PBS-Go internal typed seat-bids (the source itself says the shape is "basically a subset of entities.PbsOrtbSeatBid", `exchange/exchange_test.go` ~L5566), so Adapters and HTTP are bypassed; flags map to PBS-Go config fields.

### 4. Other JSON test data

`firstpartydata/tests/{extractfpdforbidders 28, resolvefpd 26, extractbidderconfigfpd 12}`, `hooks/hookexecution/test/*` 10, `stored_requests/backends/file_fetcher/test/**` ~9, module samples (`modules/*/sample`, `modules/prebid/rulesengine/config/**`), `router/bidder_params_tests`. Each is consumed by one Go package's tests.

### 5. Imperative Go tests

805 `*_test.go` files, 2,853 top-level `func Test...` (1,238 under `adapters/`, many of which are the one-line `TestJsonSamples` wrappers plus params tests). Table-driven Go; not data.

### 6. Bidder params schemas (not tests, but shared contract data)

`static/bidder-params/*.json`: 285 JSON Schemas, one per bidder. Each Adapter's `params_test.go` validates good/bad param objects against it (inline in Go).

## PBS-Java

### 1. Integration tests (`it`)

- **Location and count.** Classes: `src/test/java/org/prebid/server/it/` (355 entries, 349 extend `IntegrationTest`, 407 `@Test` methods; `ApplicationTest.java` alone has 27). Resources: `src/test/resources/org/prebid/server/it/` (1,589 files), of which `openrtb2/` has 356 directories, mostly one per bidder or alias, plus `floors`, `multi_bid`, `generic_core_functionality`, `storedresponse`, `skip_auction`. Other resource dirs: `amp`, `cache`, `categories`, `currency`, `gdpr-vendorlist{1,2}`, `hooks`, `info-bidders`, `profiles`, `storedimps`, `storedrequests`, `storedresponses`, `uid`, `vtrack`, plus `test-application.properties` and `test-app-settings.yaml`.
- **Shape.** Per bidder, four JSON files, e.g. `src/test/resources/org/prebid/server/it/openrtb2/adagio/`:
  - `test-auction-adagio-request.json` — the client's `/openrtb2/auction` request
  - `test-adagio-bid-request.json` — expected outgoing bidder HTTP body
  - `test-adagio-bid-response.json` — mocked bidder HTTP response
  - `test-auction-adagio-response.json` — expected auction response

  Wiring is Java (`src/test/java/org/prebid/server/it/AdagioTest.java`): `WIRE_MOCK_RULE.stubFor(post(urlPathEqualTo("/adagio-exchange")).withRequestBody(equalToJson(...)).willReturn(...))`, then `responseFor(..., Endpoint.openrtb2_auction)`, then `assertJsonEquals(...)`.
- **Assertions.** Bidder request: WireMock `equalToJson` (283 uses; only 3 pass `ignoreArrayOrder/ignoreExtraElements` flags), with `${json-unit.any-string}` / `${json-unit.any-number}` matchers for volatile fields (`tid`, `tmax`); 357 resource files use `json-unit` placeholders. Auction response: JSONAssert `NON_EXTENSIBLE` with custom ignores for `ext.prebid.auctiontimestamp`, `ext.responsetimemillis.*` (`src/test/java/org/prebid/server/util/IntegrationTestsUtil.java` ~L30–50).
- **Coverage.** Every Adapter end to end through PBS-Java core, plus AMP, cache/vtrack, cookie sync/setuid/getuids, info endpoints, events, currency rates, floors, multibid, stored responses, hooks (`it/hooks/HooksTest.java` with `SampleIt*Hook.java` implementations).
- **Coupling to PBS-Java internals.**
  - The expected bidder request includes what PBS-Java core adds, e.g. `ext.prebid.server{externalurl: "http://localhost:8080", gvlid: 1, datacenter: "local", http_method, endpoint}`, `site.domain`/`page` and `device.ua`/`ip` derived from headers that `responseFor` hard-codes (`Referer`, `X-Forwarded-For: 193.168.244.1`, `User-Agent: userAgent`; `IntegrationTestsUtil.java` ~L67).
  - Mustache-like placeholders are string-substituted in Java before comparison: `{{ <bidder>.exchange_uri }}`, `{{ <bidder>.response_time_ms }}`, `{{ cache.* }}`, `{{ event.url }}`, `{{ pbs.java.version }}` (`IntegrationTest.java` ~L121–270). 374 files under `it/openrtb2` contain `{{ ` placeholders.
  - Server config comes from `test-application.properties` / `test-app-settings.yaml` (PBS-Java property keys); bidder endpoints are pointed at WireMock there.
  - Hooks cases need Java hook classes.

### 2. Functional tests (Groovy/Spock)

- **Location and count.** `src/test/groovy/org/prebid/server/functional/tests/**`: 110 `*Spec.groovy` files, ~1,741 `def "..."` feature methods (many parameterised with `where:` tables, so executed cases are more). Subdirs: `privacy/{ccpa,coppa,dsa,gdpr,general,gpp,lmt,tcf}`, `pricefloors/` (adjustment, currency, enforcement, fetching, rules, signaling), `module/` (A/B testing, analytics tag, ortb2 blocking, request/response correction, richmedia, rule engine, optable), `storage/` (S3), `postgres/`, `prometheus/`, and top-level specs for AMP, aliases, bid adjustment, bid rounding, bid validation, cache, cookie sync, currency, debug, EIDs, events, multibid, schain, seat non-bid, stored request/response, targeting, timeout, topics header, user sync, etc.
- **Model.** 420 Groovy model classes under `functional/model/` (OpenRTB request/response, account config, PBS config); scenarios are built in code, e.g. `BidRequest.getDefaultBidRequest().tap { ... }` and `bidder.setResponse(...)` in `tests/BidRoundingSpec.groovy`. Values are often random (`PBSUtils.randomFloorValue`).
- **Execution.** Black-box: Testcontainers starts `prebid/prebid-server:latest` (`testcontainers/container/PrebidServerContainer.groovy` L27) plus a WireMock 3.3.1 container (`NetworkServiceContainer.groovy`) serving the bidder, cache, currency, floors provider, vendor list etc. (`testcontainers/scaffolding/*`), and a DB for accounts. Config is a map of PBS-Java property keys (`testcontainers/PbsConfig.groovy`, e.g. `"auction.ad-server-currency"`, `"gdpr.vendorlist.v2.http-endpoint-template"`).
- **Replayability.** The test boundary is HTTP, so in principle another server could stand in for the container; in practice every spec depends on PBS-Java config keys, the PBS-Java account DB schema (`PbsConfig.groovy` `DB_ACCOUNT_QUERY`), PBS-Java metrics names, and the Groovy model. There is no JSON fixture corpus to lift out.

### 3. Unit tests

918 `*Test.java` classes, ~8,975 `@Test` (JUnit 5 + AssertJ + Mockito). Bidders: 284 classes under `src/test/java/org/prebid/server/bidder/`, ~4,638 `@Test`, built from Java builders (`givenBidRequest(identity())`, e.g. `bidder/adagio/AdagioBidderTest.java`), asserting on `Result<List<HttpRequest<BidRequest>>>`. Modules under `extra/modules/*/src/test` (e.g. `pb-rule-engine` 36 classes); only 4 JSON resources across them. Not data.

### 4. Bidder params schemas

`src/main/resources/static/bidder-params/*.json`: 274 schemas; validated in `src/test/resources/org/prebid/server/validation/`.

## Prebid.js

### 1. Unit specs

- **Location and count.** `test/spec/**`: 970 `*_spec.js` files, ~27,376 `it(` calls. `test/spec/modules/`: 803 spec files — 541 for bid Adapters (~17,725 `it(`), 65 ID Modules (`*IdSystem`), 69 RTD Modules (`*RtdProvider`), 63 Analytics Modules, 3 Video Providers, 63 other (consent management, currency, price floors, schain, multibid, userId, sizeMapping, gptPreAuction, ...). 166 spec files outside `modules/` cover core (`auctionmanager_spec.js`, `adUnits_spec.js`, `targeting`, `fpd/`, `activities/`, `ortbConverter/`, `ortb2.5Translator/`, `libraries/`, `unit/`, ...). `modules/` has 543 `*BidAdapter.{js,ts}`.
- **Runner.** Vitest Browser Mode (Karma removed; `test/vitest/README.md`), Mocha-style `describe`/`it` with Chai and Sinon; network via `nise` fake XHR server (`test/test_deps.js` L30–35). Module-internal stubbing relies on a Vite/Babel plugin that makes exports reassignable (`test/vitest/README.md`, "How it works").
- **Shape of an Adapter spec.** Calls the Adapter's `spec` object directly: `isBidRequestValid(bid)`, `buildRequests(validBidRequests, bidderRequest)`, `interpretResponse(serverResponse, request)`, `getUserSyncs(...)` (contract in `src/adapters/bidderFactory.ts` L62–63, L150–151). 535 of 541 Adapter specs call `buildRequests`/`interpretResponse` this way. Inputs and expected outputs are inline JS object literals, e.g. `test/spec/modules/adagioBidAdapter_spec.js` L142ff.
- **Coupling.** Inputs are Prebid.js-internal bid request objects (`params`, `mediaTypes`, `ortb2`, `ortb2Imp`, `bidId`, ...) and outputs are Prebid.js bid objects (`cpm`, `ad`, `width`, `height`, `currency`, `netRevenue`, `ttl`, `meta`), not OpenRTB. Assertions are typically partial (`expect(x.foo).to.equal(...)`), not whole-payload. Many specs stub Prebid.js internals with Sinon (`config.getConfig`, storage manager, utils). 235 Adapters in `modules/` reference `ortbConverter`/ORTB, so their outgoing body is OpenRTB, but the spec still asserts on it piecemeal in JS.
- `test/fixtures/` holds 29 JSON/JS files used by core specs (`bid-responses.json`, `ad-server-targeting.json`, `targeting-map.json`, `cpmInputsOutputs.json`, `config.json`, `video/*`).

### 2. E2E tests

- `test/spec/e2e/**`: 10 WebdriverIO specs (banner, instream, outstream, native, multi-bidder, plus modules: bid click, bidderSettings, GDPR consent management, currency, and a triplelift banner) driving 11 HTML pages in `test/pages/` (`wdio.conf.js`, `wdio.shared.conf.js`). Example: `test/spec/e2e/banner/basic_banner_ad.spec.js` asserts `pbjs.getAdserverTargeting()` keys (`hb_pb`, `hb_bidder`, ...) and that a GAM creative iframe renders.
- `test/fake-server/` serves bidder responses: `fixtures/<bidder>/<case>/{request.json, response.json, description.md}` (25 files, bidders `msft` and `triplelift` only), matched by `responders/<bidder>.js` via `makeResponder.js`; `bundle.js` rewrites Adapter endpoints to the fake server (`test/fake-server/README.md`).
- These request/response pairs are declarative and Adapter-level, but there are only a handful and they need a real browser, a page and GPT.

## Overlaps between PBS-Go and PBS-Java

- **No shared files.** Byte-identical JSON between the two trees: 22 hashes, of which essentially all are `static/bidder-params` schemas, one WURFL module sample (`modules/scientiamobile/wurfl_devicedetection/sample/request_data.json` = `extra/modules/wurfl-devicedetection/sample/request_data.json`) and an empty file. No test fixture is shared.
- **Bidder overlap by name.** Of 282 PBS-Go Adapters with JSON tests and 355 PBS-Java `it/openrtb2` dirs, 248 names match exactly (264 after lowercasing and stripping `_`). PBS-Java's extra dirs are mostly aliases or Java-only bidders plus core-feature dirs (`floors`, `multi_bid`, `generic_core_functionality`, `storedresponse`, `skip_auction`). Name matching is approximate: bidder codes and dir names are not guaranteed to correspond.
- **Different test boundary for the same Adapter.** PBS-Go fixtures exercise one Adapter in isolation (bidder-scoped `BidRequest` in, HTTP calls + typed bids out), usually several cases per Adapter. PBS-Java ITs exercise the whole server (client auction request in, final auction response out), usually one happy-path case per Adapter, with core enrichment baked into the expected bidder request. Turning a PBS-Java IT into a PBS-Go-style Adapter case would need PBS-Java's core transformations stripped; the reverse would need core behaviour added.
- **Bidder params schemas.** 258 bidder names have schemas in both; only 19 are byte-identical.
- **Endpoint/core.** PBS-Go has JSON endpoint and exchange fixtures for core behaviour; PBS-Java covers the same area mostly with Groovy functional specs (privacy, floors, multibid, targeting, cache, AMP, etc.) and a few ITs. There is no common format.

## Overlap with Prebid.js

Approximate name match of the 537 Prebid.js bid Adapter spec names (lowercased, `_` stripped) against PBS-Go JSON-tested Adapters: 219; against PBS-Java `it/openrtb2` dirs: 230; in all three: 207. Prebid.js Adapters are separate implementations from the PBS ones (different request-building code and inputs), so a shared name does not imply equivalent fixtures.

## Replayability notes (facts only)

- The only large, already-declarative corpora are PBS-Go's Adapter JSON tests (3,665 files) and PBS-Java's IT JSON (~1,589 files). Prebid.js and PBS-Java functional tests are code.
- PBS-Go Adapter fixtures need, per Adapter, values that live in Go test code (endpoint template, server config, fake RNG) and expect PBS-Go error strings in 1,549 files.
- PBS-Java IT fixtures need the placeholder substitution and json-unit matchers described above, PBS-Java's fixed request headers, and PBS-Java core enrichments (`ext.prebid.server`, `site`/`device` from headers, `ext.prebid.meta.adaptercode`, `origbidcpm`, `responsetimemillis`) in the expected bodies.
- PBS-Go endpoint and exchange fixtures need PBS-Go-specific config knobs and, for exchange, PBS-Go internal bid shapes.
- Prebid.js unit specs have no data layer to extract; the closest declarative pieces are `test/fixtures/*.json` and the two-bidder `test/fake-server/fixtures`.
