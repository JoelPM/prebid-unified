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
| [`core-sim.ts`](core-sim.ts) | Just enough Core to drive it: param extraction, schema, floors, status, media type, syncs |
| [`fixtures/pbs-go-openx/`](fixtures/pbs-go-openx) | PBS-Go's own OpenX fixtures, copied unchanged |

## The contract in one paragraph

An Adapter is **two pure functions over OpenRTB plus a Manifest section**. `buildRequests(input, ctx)` gets the redacted BidRequest with only this bidder's imps, and each imp's params already extracted, schema-validated and typed. It returns request descriptors: any number, each with `impIds`. `interpretResponse(input, ctx)` gets one 200 response, parsed and normalized, and returns bids with optional `mediaType`, `meta` and `seat`, plus a currency. An optional `checkParams` covers cross-field rules the schema can't express. The Adapter never fetches, never sees a Capability, never mutates its input (input is frozen), and **never sees which Environment it runs in**.

## Result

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

- A non-OpenRTB bidder (TripleLift, IX, GumGum: proprietary JSON). The contract allows it (`responseFormat: 'json'`, any body), but it isn't ported here.
- `onBidWon` / `onTimeout` / `onSetTargeting` (32% of Prebid.js Adapters). These would be Public API events an Adapter subscribes to, firing through the scheduler. Not modelled.
- Fetch count per auction / fan-out (separate ticket), and Adapter-scoped storage.
- Type-checking: no `tsc` was available offline. Node strips the types and runs the files, but the types haven't been checked.
