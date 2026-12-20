# PROTOTYPE: the Adapter contract (throwaway, never merged)

Question: [What is the Adapter contract?](https://github.com/JoelPM/prebid-unified/issues/16)

```sh
node prototype/adapter-contract/run.ts            # Node 23+, nothing to install
node prototype/adapter-contract/run.ts --verbose  # also dumps dropped imps, errors, bids per fixture
```

| File | What it is |
|---|---|
| [`contract.ts`](contract.ts) | Stub of the Public API types for the Adapter Kind and its Manifest section |
| [`openx/manifest.ts`](openx/manifest.ts) | OpenX's Manifest (data only); parts for `browser` and `server` |
| [`openx/adapter.ts`](openx/adapter.ts) | OpenX ported **once**, from Prebid.js `openxBidAdapter.js` and PBS-Go `adapters/openx` |
| [`smaato/`](smaato) | Smaato ported once ([`adapter.ts`](smaato/adapter.ts)) |
| [`kargo/`](kargo) | Kargo: [`server.ts`](kargo/server.ts) (OpenRTB passthrough) and [`browser.ts`](kargo/browser.ts) (Kraken), chosen per part in [`manifest.ts`](kargo/manifest.ts) |
| [`core-sim.ts`](core-sim.ts) | Just enough Core to drive it: param extraction, schema, floors, status, media type, syncs |
| [`ix/`](ix), [`rubicon/`](rubicon), [`pubmatic/`](pubmatic) | Round 3 ports, each with a `FINDINGS.md` |
| [`harness.ts`](harness.ts), `*/suite.ts` | Fixture runner; each adapter folder registers itself |
| [`fixtures/`](fixtures) | Each bidder's PBS-Go fixtures, copied unchanged (Smaato's and Kargo's prefixed with their folder) |

## Round 3: Index (IX), Magnite and PubMatic, and where the six adapters land

Three of the biggest Prebid adapters, each ported by a separate session against the round-2 contract, then merged. Per-adapter detail is in [`ix/FINDINGS.md`](ix/FINDINGS.md), [`rubicon/FINDINGS.md`](rubicon/FINDINGS.md) and [`pubmatic/FINDINGS.md`](pubmatic/FINDINGS.md).

```
node prototype/adapter-contract/run.ts              # all six
node prototype/adapter-contract/run.ts --only=ix    # one
```

| Adapter | Server part vs its PBS-Go fixtures | Code files (lines) | Was (Prebid.js + PBS-Go) |
|---|---|---|---|
| OpenX | 9 pass, 1 KD (of 10) | 1 (90) | 206 + 315 |
| Smaato | 20 pass, 9 pass\*, 12 KD (of 41) | 1 (127) | 413 + ~660 |
| Kargo | 4 pass, 1 KD (of 5) | **2** (28 + 145) | 530 + 92 |
| IX | 26 pass, 5 pass\*, 5 KD (of 36) | **2** (121 + 179, Browser core paths only) | 2,028 + 467 |
| Magnite (`rubicon`) | 13 pass, 2 pass\* (of 15) | **2** (201 + 168, + 118 of size IDs) | 1,275 + 1,125 |
| PubMatic | 18 pass, 3 pass\*, 2 KD (of 23) | 1 (266) | 883 + 719 |
| **Total** | **90 pass, 19 pass\*, 21 KD, 0 fail (of 130)** | | |

Prebid.js has two Magnite adapters. `rubiconBidAdapter.js` (bidder code `rubicon`, which both PBS Hosts also use) is the one ported here: GET "fastlane" requests for banner, and video/native posted to Magnite's own hosted Prebid Server. `magniteBidAdapter.js` (bidder code `magnite`, added 2026-03) is the newer OpenRTB adapter; porting it would mean a third code file.

### The five open decisions, across all six

| Decision | OpenX | Smaato | Kargo | IX | Magnite | PubMatic | Verdict |
|---|---|---|---|---|---|---|---|
| 1. Code never sees the Environment | 1 file + `partConfig` | 1 file + `partConfig` | 2 files | 2 files | 2 files | 1 file + `partConfig` | **Holds for all 6.** Half need a code file per part. Two of the one-file ports carry a boolean in `partConfig` that is an Environment check by another name |
| 2a. Server `/cookie_sync` from Manifest data | fits | fits | fits | fits | fits | fits | **Holds** (PBS already does this) |
| 2b. Browser syncs from Manifest data | ✗ (`delDomain`) | fits | ✗ (storage, seed, opt-out) | ½ (iframe yes; image needs `siteId`, Core config, response) | fits | ✗ (`publisherId`) | **2½ of 6 fit.** Data alone isn't enough in Browser |
| 3. No PAAPI output | 1 KD | | | 3 KD (1 changes bids) | | 1 KD | Costs 5 KDs; acceptable |
| 4. Only 200s reach the Adapter | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | **Holds.** Nobody needed `handlesStatus` |
| 5. Params beside the imp | ✓ | ✓ | re-adds to `imp.ext.bidder` | re-adds to `imp.ext.bidder` | needs params at response time | has **request-level** params | **Holds**, with three gaps (below) |

### What all six say about the contract

1. **"Part" is the unit, not the Adapter.** Round 2 moved `code` and `responseFormat` into Manifest parts. Round 3 adds `mediaTypes` (Magnite's Browser part serves only banner) and `userSync` (IX's Browser and Server sync URLs differ). Proposal: every field in the Adapter's Manifest section may be set per part, with the section-level value as the default.
2. **Stripping `ext.prebid` means handing Core facts back explicitly.** Each port needed one or more back:
   - ad unit code (Kargo, OpenX);
   - page and history counters (Kargo);
   - calling channel (IX);
   - multibid limit (Magnite);
   - bidder code / alias and allowed alternate bidder codes (PubMatic);
   - request-level bidder params (PubMatic, and Magnite's request-level debug override).

   They arrived as one-off fields. They belong in **one typed, versioned "auction facts" object** in the Public API, the Core-owned non-OpenRTB data that [Which typed OpenRTB model does Core use, and where does non-OpenRTB data live?](https://github.com/JoelPM/prebid-unified/issues/20) is about.
3. **Params have three scopes, not one.**
   - **Per imp:** as now.
   - **Per request:** PubMatic's `wrapper` (from `ext.prebid.bidderparams`) and "first non-empty `publisherId`". These want a `requestParams` schema in the Manifest.
   - **At response time:** Magnite's `cpmoverride`. `interpretResponse` now gets the imps it covers.
4. **No Adapter state.** Three ports carried state from one auction to the next: Kargo's session ID, PubMatic's `cpmAdjustment` (counted in `onBidWon`, sent on the next request) and IX's `vpd`. The contract keeps refusing state. Core supplies page facts, and Core can supply PubMatic's adjustment data, since Core knows original vs converted CPM.
5. **Floors: one number per imp isn't enough.** IX and PubMatic send floors per size or per format, which `imp.bidfloor` can't carry. IX added `AdapterImp.floors[]`. This is a Core floors question, not an Adapter one.
6. **Storage writes and renderers now exist.**
   - **Storage writes:** IX writes `localStorage`, via `storageWrites` to declared keys only, applied by Core.
   - **Renderers:** IX and PubMatic (outstream) want to ship a renderer. IX added `AdapterBid.renderer` (Browser only, origin declared). PubMatic's Blue Billywig renderer stays a Known Difference. Whether renderers belong to Adapters or to Video Provider / Rendering is still open.
7. **Config is secret by default.** Magnite's Server config holds XAPI basic-auth credentials. A part must receive only the config keys it declares, and the Manifest can mark a key `x-secret`.
8. **Core should drop bids on imps the bidder wasn't sent.** PBS-Go hands `MakeBids` the unfiltered request, so IX bids on an imp Core had dropped. The contract gives the Adapter only what was sent, and Core should reject such bids for every Adapter.
9. **A Public API helper for raw JSON members.** IX and PubMatic each wrote code to cut a member out of a JSON string without re-serializing it, to keep native `adm` byte-equal; prebid-core hit the same thing. One helper would save every native bidder from writing it.
10. **One Adapter already does a Handoff.** Prebid.js's `rubicon` sends video/native to Magnite's own Prebid Server from inside the Adapter. Under [ADR 0003](../../docs/adr/0003-handoff-is-the-external-contract-with-a-work-list.md) that's a Delegate Handoff, so it becomes Deployment config, not Adapter code.

### Fixture-corpus problems the parity harness will meet

- **Missing input:** fixtures with no bidder params (Kargo), or no `request.ext`, which changes PubMatic's output.
- **Imps PBS's own validation rejects:** for example an imp with no media type (Kargo).
- **Keys PBS-Go reads case-insensitively:** `httpcalls` in lower case (IX).
- **Placeholders:** a literal `"uri"` endpoint (Magnite).
- **Hidden order dependence:** Magnite's Go adapter walks imps through a map, but every fixture has one imp, so the tests never see the random order.
- **Error text:** where Core raises the error now, the text differs, so the harness should compare an error's kind and imp, not its text.

## Round 2: Smaato and Kargo

OpenX was the easy case: OpenRTB on both sides, with no storage, events or headers. Round 2 adds two adapters picked to break the contract:

- **Smaato:** one request per imp per media type; bid type and TTL come from response headers; it needs a clock; it rewrites markup; malformed `user.ext`/`site.ext` reject the whole bidder.
- **Kargo:** the Browser speaks Kargo's proprietary Kraken JSON, while the Server forwards OpenRTB to a different endpoint. The Browser side also reads its own cookie and localStorage, keeps page-level counters in module variables, sends an `onTimeout` beacon, and computes syncs from storage.

```
node prototype/adapter-contract/run.ts --only=smaato   # or openx, kargo
```

| Adapter | Server part vs its PBS-Go fixtures | Code | Was |
|---|---|---|---|
| OpenX | 9 pass, 1 KD (of 10) | 90 lines, one file for both parts | 206 (Prebid.js) + 315 (Go) |
| Smaato | 20 pass, 9 pass\*, 12 KD, **0 fail** (of 41) | 127 lines, one file for both parts | 413 + ~660 |
| Kargo | 4 pass, 1 KD (of 5) | 28 (server) + 145 (browser), **two files** | 92 + 530 |

`pass*` means the fixture expects an error and the port produced one. Six of those nine use PBS-Go's exact text. The other three differ because Core now raises the error: the status-code error, the schema errors, and the unsupported media type. So the parity harness should compare an error's kind and imp, not its text.

The 12 Smaato Known Differences:
- **9 ad-pod fixtures** depend on PBS's `/openrtb2/video` entry point, which [ADR 0004](../../docs/adr/0004-migration-shims-are-frozen-translators.md) drops. Pods would key on OpenRTB 2.6 `podid` instead.
- **Floor with no conversion rate:** Core drops the floor instead of failing the bidder.
- **No imps:** Core never calls an Adapter with no imps.
- **An expired bid keeps `exp: 0`.** PBS-Go's `omitempty` drops that field, so the expired bid gets the default 300 s TTL. That's a PBS-Go bug.

The Kargo Known Difference is a fixture whose imp has no media type. PBS's own request validation rejects that before any Adapter runs.

### What round 2 changed in the contract (all marked `v2` in `contract.ts`)

| Need | Who forced it | Contract answer |
|---|---|---|
| Clock, random IDs | Smaato TTL header, Kargo `ts`/sync seed | `ctx.now()`, `ctx.uuid()`: fixed in fixtures |
| Ad unit code | Kargo `code`, OpenX `divid` | `AdapterImp.adUnitCode`; Core takes it from `imp.ext.prebid.adunitcode` before stripping `ext.prebid` |
| Own cookies / localStorage | Kargo `krg_crb`, page-view keys | Declared per part in the Manifest (`deviceStorage`); Core reads only those keys under `deviceAccess` and passes the values in `BuildRequestsInput.storage`. Server/Edge get cookies from the incoming request, never localStorage. An undeclared cookie in the demo doesn't leak |
| Module state across auctions | Kargo session UUID, request counter per page path | Not given. Core supplies `page.viewId` and `page.bidderRequestCount` (Browser only) and per-imp `history` counters instead. Kargo's own code has a TODO to use Prebid's page view ID |
| Event handlers | Kargo `onTimeout` (32% of Prebid.js Adapters have one) | `onEvent(event) → OutgoingRequest[]`: pure, beacons go through the scheduler as Deferred Work |
| Per-bid `netRevenue`, TTL | Smaato `bid.ext.net`, `X-Smt-Expires` | `AdapterBid.netRevenue`; TTL is OpenRTB `bid.exp` |
| Video duration from a custom field | Smaato `bid.ext.duration` | `AdapterBid.video`, else Core derives it from `bid.dur`/`bid.cat[0]` |
| Different code / wire format per part | Kargo | Manifest `parts.<env>.code` and `parts.<env>.responseFormat` |
| Output bids | Smaato's `bidderName` (non-OpenRTB) must not leak, but feeds `meta` | The Adapter reads the raw body; Core keeps only OpenRTB `Bid` members on output |

### What round 2 says about the open decisions

1. **The Adapter doesn't know its Environment: holds, refined.** Smaato is one code with only `partConfig.client` differing, like OpenX's `bc`. Kargo can't be one code: its two integrations share nothing but the bidder. The contract copes without an Environment check, because the **Manifest picks the code per part**, and neither file branches. So the rule becomes "code never sees the Environment; a Vendor ships one code per part if it must."
2. **Data-only user syncs: 1 of 3 Browser integrations fits.**
   - **Smaato** fits, apart from Prebid.js's `maxUrls` from `userSync.syncsPerBidder`. Core could append that itself.
   - **OpenX** doesn't: its sync depends on the publisher's `delDomain`.
   - **Kargo** doesn't either. It needs a client ID from its own storage, a random seed and a `us_privacy` opt-out rule.

   The prototype now has an optional Browser-only `userSyncs({ storage, consent }, ctx)` hook, while Server/Edge `/cookie_sync` stays data only, since no auction is behind it. Either way, Kargo is the case to decide on.
3. **No PAAPI:** unchanged.
4. **Only 200s reach the Adapter:** held for all three; no port needed `handlesStatus`.
5. **Params beside the imp:** held. One new cost: a **passthrough Adapter has to put params back** (Kargo's server reads `imp.ext.bidder`).

### Other things round 2 surfaced

- **A proprietary Browser format ends up rebuilding Prebid.js's ad unit shape** from OpenRTB: Kraken wants `banner.sizes`, `video.playerSize` and native `ortb`. That's the cost of "Adapters only see OpenRTB". It's cheap here, but every proprietary bidder pays it.
- **Kargo loses `refererInfo`** (it has `site.page`/`ref`) and **its own session UUID** (replaced by Core's page view ID). Both are Known Differences unless Kargo objects.
- **Per-bid currency:** Kraken can price each bid in its own currency, but the contract has one currency per response. Kargo takes the first bid's. Real use is probably nil, but it's a Known Difference.
- **Smaato's Prebid.js `params.endpoint`** is a host chosen by params, which ADR 0005 forbids, so it moves to Operator config. **`params.app` (geo, ifa)** is a Browser hack for apps and becomes a Known Difference.
- **Header vs `mtype`:** PBS-Go Smaato reads the bid type from a header, and Prebid.js reads `mtype`. One port does header first, then `mtype`. Each Host would have accepted bids the other rejects.
- **Banner click-tracker markup** differs between Hosts (Go `url.QueryEscape` vs JS `encodeURIComponent`). The port uses Go's, so this is a Known Difference vs Prebid.js.
- **Kargo's PBS-Go fixtures carry no params** (`imp.ext.adSlotID`, not `imp.ext.bidder`), which real PBS never sends. The harness adapts them, and the parity harness will meet this again in other bidders' corpora.

## The contract in one paragraph

An Adapter is **two pure functions over OpenRTB plus a Manifest section**. `buildRequests(input, ctx)` gets the redacted BidRequest with only this bidder's imps, and each imp's params already extracted, schema-validated and typed. It returns request descriptors: any number, each with `impIds`. `interpretResponse(input, ctx)` gets one 200 response, parsed and normalized, and returns bids with optional `mediaType`, `meta` and `seat`, plus a currency. An optional `checkParams` covers cross-field rules the schema can't express. The Adapter never fetches, never sees a Capability, never mutates its input (input is frozen), and **never sees which Environment it runs in**.

## Round 1 result (OpenX)

- **Server part vs PBS-Go's fixtures: 9/10 JSON-equal (request URI, body and imp IDs, then bids, type and currency), 1 Known Difference** (`fledge.json`: no PAAPI output).
- **The same code as a Browser part** on Prebid.js-shaped ad units produces the Prebid.js-style request: `/openrtbb/prebidjs`, `bc: hb_pb_ortb_2.0`, `ext.pv`, the floor converted to USD by Core, customParams, and `params.video` merged into `imp.video`.
- **Size:** `adapter.ts` is ~95 lines for both integrations, against 206 (Prebid.js, plus ortbConverter) + 315 (PBS-Go).

## What moved out of the Adapter into Core (to react to)

| Was in the Adapter | Now | Why |
|---|---|---|
| Skipping imps with no banner/video/native (Go) | Core, from Manifest `mediaTypes` | Every Adapter does it |
| Pulling `imp.ext.bidder`, deleting `ext.prebid`/`ext.bidder` (Go) | Core | Every PBS Adapter does it; Prebid.js never had it in ext |
| Unit-required / delDomain-or-platform (Prebid.js `isBidRequestValid`) | JSON Schema + `checkParams` | ADR 0005; only the "sized banner may omit unit" rule needed code |
| Forcing floors into USD (Prebid.js `overrides.imp.bidfloor`) | Core, from Manifest `floorCurrency` | Declarative; Go OpenX ignored `bidfloorcur`, which is a latent bug |
| 204 / 400 / non-200 handling (Go) | Core default; `handlesStatus: true` opts out | Java and Prebid.js already do it in the Host |
| Media type from `mtype`, falling back to the imp (Go `getBidType`) | Core | Common fallback; Adapter may still set `mediaType` |
| Video primary category and duration (Go `getBidVideo`) | Core, from `bid.cat[0]` and `bid.dur` | Bidder-independent |
| ad unit → OpenRTB, native request building (Prebid.js `ortbConverter`) | Browser Core, before any Adapter | The OpenRTB-first data model: Adapters only see OpenRTB |
| `ttl`, `netRevenue` per bid (Prebid.js) | Manifest `bidDefaults` | Static for OpenX (and most bidders) |
| `getUserSyncs` (Prebid.js code) + `userSync` (PBS YAML) | Manifest `userSync` templates, data only | `/cookie_sync` has no auction, so syncs can't depend on one |
| `fetch` via `ajax` (Prebid.js) / Host HTTP client (PBS) | Core's scheduler | Consent-enforced, origin-checked, fan-out-limited |

## Decisions the prototype forced, to accept or reject

1. **The Adapter doesn't know its Environment.** Per-Environment differences are data in the Manifest part: `endpoint` and a typed `partConfig` (OpenX: `bc`, `sendPrebidVersion`). This keeps one fixture → one output in every Environment, and lets a Handoff move the Adapter without changing what the bidder gets. The cost shows in `sendPrebidVersion`: a boolean in `partConfig` is an Environment check by another name. The alternative is `ctx.environment`.
2. **Params sit beside the imp, not in it.** `AdapterImp = { imp, params }`, with `ext.prebid`/`ext.bidder` stripped. Request-level params (OpenX `delDomain`, `platform`) come from the first imp. PBS-Go takes the last one, so mixed values across imps would be a Known Difference.
3. **Request descriptors out, never a fetch.** Bodies are objects (Core serializes and gzips per Manifest) or strings. Core refuses a URL whose origin the Manifest part doesn't declare.
4. **Only 200s reach `interpretResponse` by default.** The response is parsed per `responseFormat` (`openrtb` | `json` | `text`) and normalized (prebid-core #26). PBS-Go's exact error strings ("Run with request.debug = 1…") become Known Differences on the fixtures that expect them.
5. **Errors are values, never throws:** `{ kind: bad-input | bad-response | internal, message, impId? }`, each becoming a recorded outcome.
6. **No PAAPI output.** OpenX's `fledge_auction_configs` is dropped. If PAAPI (or a successor) matters, it's an additive field later.
7. **User syncs are data only.** Macros: consent, `{{redirect}}` and `{{config.*}}`; no params or response data. Prebid.js OpenX's publisher-specific sync (`https://<delDomain>/w/1.0/pd`, or `ph=<platform>`) can't be expressed, so it becomes a Known Difference. In Browser, `{{redirect}}` renders empty.
8. **Bid output is `{ bid: OpenRTB Bid, mediaType?, meta?, seat? }`**, with currency per response. Prebid.js-only bid fields come from Manifest `bidDefaults` and Core.

## OpenX-specific Known Differences the port produced

These are vs Prebid.js, unless marked PBS-Go.

- `device.dnt` is no longer forced to 0. Prebid.js overwrote the page's value, which is arguably a bug.
- `imp.ext.divid` (the ad unit code) isn't sent: OpenRTB has no slot for it beyond `imp.ext.gpid` / `tagid`. Open: should Browser Core carry the ad unit code in a standard place?
- `at: 1` is set by Browser Core's converter, not the Adapter.
- The Browser now sends `video.ext.rewarded` for `rwdd=1`, like PBS-Go, and strips other `video.ext`.
- PBS-Go: the `coppa`/`test`/`response_template_name` params now work on the Server too.
- PBS-Go: `bidfloor` arrives in USD if `bidfloorcur` was another currency.

## Not covered

- Adapters that **write** Device Storage, or need a Capability beyond fetch (none of the three do).
- `onBidWon` with `burl`/`nurl` firing, which Core may own outright. Only `timeout` is exercised.
- A Prebid.js parity oracle: the Browser parts are checked by reading their output, not against Prebid.js test expectations (those are code, not fixtures).
- Fetch count per auction / fan-out (separate ticket), and Adapter-scoped storage.
- Type-checking: no `tsc` was available offline. Node strips the types and runs the files, but the types haven't been checked.
