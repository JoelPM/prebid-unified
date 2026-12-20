# IX (Index Exchange) vs the Adapter contract (PROTOTYPE, throwaway)

```
node prototype/adapter-contract/run.ts --only=ix
```

## Result

| | Server part vs PBS-Go's 36 IX fixtures | Code | Was |
|---|---|---|---|
| IX | **26 pass, 5 pass\*, 5 KD, 0 fail** | `server.ts` 121 + `browser.ts` 179 lines, **two files** chosen per part | Go 467 + Prebid.js 2,028 |

- **`pass*`:** 5 fixtures expect an error, and the port produced one.
  - **Two are malformed params:** missing (`{}`) and `imp.ext.prebid: 1`. Core drops the imp ("params missing"), where PBS-Go reports a JSON decode error.
  - **Two are HTTP statuses (400, 404):** Core's text.
  - **One is a bid for an unknown imp:** the port's own message, identical to PBS-Go's.
- **Native 1.2 → 1.1 tracker merge: byte-equal `adm`** on all four native fixtures. To get there, the port re-serializes in PBS-Go's struct order with its `omitempty` rules, and without HTML escaping.
- **Blanket difference, applied to every fixture in `suite.ts` `adapt`:** `ext.ixdiag.pbsp`/`pbsv` name the implementation. PBS-Go's tests expect `"go"`/`"unknown"`; the port reports `"unified"` and the Prebid Unified version. This is intended, but it touches every request body, so I'm calling it out.
- **Fixture quirk:** 3 IX fixtures spell `httpcalls` in lower case. PBS-Go reads fixture JSON case-insensitively, so they run there. `adapt` maps the key, and the shared harness should probably do this itself.

## Contract changes needed (all additive, marked `// v3 (ix)`)

`contract.ts`:
1. **`AdapterImp.floors?`:** floors per media type and size. Prebid.js IX puts a floor on every banner size (`banner.format[].ext.bidfloor`) and on `video.ext`/`native.ext`, from `getFloor({ mediaType, size })`. A single `imp.bidfloor` can't say "300x250 at 1.20, 300x600 at 2.50". Kargo and Smaato call `getFloor` too, but only with `size: '*'`.
2. **`BuildRequestsInput.channel?`:** the calling integration (PBS `ext.prebid.channel`). IX's Server request echoes `ext.prebid.channel` and puts its version in `ixdiag.pbjsv`, and Core strips `ext.prebid`.
3. **`InterpretResponseResult.storageWrites?`:** Device Storage writes, to declared keys only, applied by Core. IX stores response `ext.features` in `localStorage` for an hour. This is the first port that writes storage.
4. **`AdapterBid.renderer?`:** IX's outstream renderer URL (response `ext.videoplayerurl`), for Browser Core's Rendering to load through Script Loading.
5. **`checkParams(imp, ctx)`:** the second argument is new. IX's validity depends on Operator config (`exchangeId` waives `siteId`).

`core-sim.ts`: wiring for the five changes above (`CoreOptions.floors`, `CoreOptions.config`, passing `channel`, a storage-write check against declared keys, renderer pass-through, `checkParams(…, ctx)`). The other suites are unchanged: OpenX 9/1, Smaato 20/9/12, Kargo 4/1, 0 fail.

## The five open decisions

1. **The Environment is hidden from code; one code per part is allowed. Holds, and IX needs two files.** The Browser endpoint speaks IX's own dialect: `siteID` per imp, per-size floors in `banner.format[].ext`, a large `ixdiag`, `text/plain` POST with `?s=<siteId>`. It also **answers in cents** (÷100, except JPY). The Server endpoint is plain OpenRTB with params left in `imp.ext.bidder`, and answers in dollars. The same response body means a different price depending on the part, so one code would need an Environment switch. Two files keep both Environment-blind. They share one helper (`siteIdOf`) as a Vendor library.
2. **User syncs: data-only on Server, an optional Browser hook. Partly fits, and shows a new gap.**
   - **The Browser iframe sync** (`js-sec.indexww.com/um/ixmatch.html`) is a fixed URL, so data fits.
   - **The Browser image sync** needs the last request's `siteId`, `userSync.syncsPerBidder` (Core config) and a response override (`ext.publishersyncsperbidderoverride`). The Kargo-shaped hook (`{ storage, consent }`) can't express that. It would need params or response data, or the image path becomes a Known Difference.
   - **New gap:** the Browser and Server sync URLs differ (ixmatch.html vs `ssum-sec.casalemedia.com/usermatch`), so `userSync` templates need to be **per part**, like `code` and `responseFormat`.
3. **No PAAPI.** IX sends `protectedAudienceAuctionConfigs`. That gives 3 Known Differences, one of which changes bids (see below).
4. **Only 200s reach the Adapter.** Held: 204, 400 and 404 all behaved as PBS-Go does.
5. **Params beside the imp.** Held, with the same passthrough cost as Kargo: IX's Server reads `imp.ext.bidder`, so `server.ts` puts params back (and copies `sid` to `imp.ext.sid`).

## Known Differences (5)

- **`fledge.json`, `fledge-no-bid.json`:** no PAAPI output; bids match.
- **`bad-fledge.json`:** PBS-Go fails the whole response on a malformed auction config and drops its bids. The port ignores PAAPI and keeps the bids.
- **`multi-imp-requests-error.json`:** IX bids on an imp it was never sent, because Core dropped it for invalid params. PBS-Go accepts the bid because `MakeBids` gets the unfiltered request; the port sees only what was sent and rejects it. Request bodies match. **I think the port is right, and Core should reject such bids for every Adapter.**
- **`bad-response-body.json`:** a gap in the simulator, not a contract difference. A wrong-typed `BidResponse.id` would be rejected by Core's typed decode (prebid-core #26), which core-sim doesn't model.

Plus the blanket `ixdiag.pbsp`/`pbsv` difference above.

Browser-side Known Differences vs Prebid.js. These are by reading the code; there's no Prebid.js oracle.
- **`window.headertag.getIdentityInfo()` (RTI):** reads another IX script's global. Dropped; it belongs in an ID Module.
- **`divId`:** found through a GPT slot lookup in the DOM. Dropped from `ixdiag`.
- **Renderer preference:** Prebid.js uses IX's renderer only if the ad unit has none of its own, and ad-unit renderer config isn't OpenRTB. The port always offers it.
- **`displaymanager`:** chosen from the renderer URL. Not sent.
- **`syncsPerBidder` in `ixdiag`:** Core config the Adapter can't see. Not sent.
- **`ixdiag.vpd`:** module state. Dropped.
- **Missing-size imps:** gone. Prebid.js cloned one imp per ad-unit size when `params.size` didn't cover it; OpenRTB `banner.format` already carries every size.
- **Params:** `siteId` may be a number (Prebid.js) as well as a string (PBS-Go). The slot ID is `id` in Prebid.js and `sid` in PBS-Go, and the one schema accepts both.

## Left out of the Browser port

- **Video validation:** `checkVideoParams` (required mimes/durations, params.video vs mediaTypes.video) and the outstream minimum player size.
- **Placement from context:** `placement` derived from `context` (instream 1, outstream 3/5). OpenRTB input already has `plcmt`.
- **Feature toggles:** the `ext.features` request side. Prebid.js requests none today, but reads, expires and writes them; only the write is ported.
- **`ixdiag.err`:** clearing the `ixdiag` localStorage key on that flag.
- **The image-sync path**, and per-media-type `siteId` on multi-format imps beyond the simple rule.
- **`MAX_REQUEST_LIMIT`:** 4 requests in name, but Prebid.js only ever pushes one.

## Surprises

- **Prices in cents:** the same bidder's Browser endpoint returns cents while its Server endpoint returns dollars. That alone forces separate code per part, and a parity harness comparing Browser and Server output would need to know.
- **Per-size floors are a Core-to-Adapter data gap**, not just IX's: OpenRTB `imp.bidfloor` is one number per imp.
- **PBS-Go hands `MakeBids` the unfiltered request**, so IX can return bids on imps it never received. The contract's "the request as sent" is stricter, and better.
- **PBS-Go's IX is `disabled: true` with no default endpoint** in bidder-info. The Server part's endpoint here is a placeholder; an Operator must configure it.
- **The native merge needed Go's struct field order** to stay byte-equal. JSON-equal comparison of the *outer* bid doesn't help when the inner `adm` is a string.
