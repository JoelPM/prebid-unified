# PROTOTYPE: the native Browser API (throwaway, never merged)

Question: [What API do pages call in the Browser?](https://github.com/JoelPM/prebid-unified/issues/18)

```sh
cd prototype/browser-api && npx -p typescript@5 tsc -p .   # the "run": api, page and facade type-check
```

Assumption: this is an API-shape question, so the prototype is types plus two versions of the same page, read side by side, not a UI.

| File | What it is |
|---|---|
| [`api.ts`](api.ts) | The native API stub: OpenRTB in, `AuctionResult` out, `render` / `adServer.apply` / `on` beside it |
| [`page.native.ts`](page.native.ts) | A typical GAM page: 2 display units, 1 instream video, FPD, lazy load, refresh, a latency logger |
| [`page.pbjs.js`](page.pbjs.js) | The same page against Prebid.js 10 today |
| [`facade.ts`](facade.ts) | Sketch of the `pbjs` Migration Shim over the native API, enough to cover `page.pbjs.js` |
| [`SIDE-BY-SIDE.md`](SIDE-BY-SIDE.md) | Every `pbjs` method and event → native, Deployment, facade or Known Difference |

## The proposal

1. **A page is an External Client that runs in-process.** `pb.auction()` takes the same OpenRTB request (the page's part of it) and returns the same bids and per-bidder outcomes as a Handoff. A page and a Server caller speak one contract.
2. **An ad unit is an OpenRTB imp.** `imp.id` is the ad unit code, and bidders sit in `imp.ext.prebid.bidder` as in PBS. Prebid.js's `mediaTypes`/`bids[]` shape exists only in the facade, so ADR 0006's "convert ad units in Browser" moves out of Core.
3. **No runtime config.** What `setConfig` holds today is Deployment config, fixed at build. The page sets request defaults (first-party data) and anything the Deployment declares in `PageConfig`. Bidder params are typed from the Manifests by the build.
4. **No queryable bid store.** Each auction returns its result as a value. History ("highest unused bid", "all winning bids") is facade state.
5. **Browser-only verbs:** `render`, `adServer.apply` (the Ad Server Module's Browser Part), `track`, `userIds`, `consent`, `newPageView`.
6. **One event catalogue of 14 events**, shared with Analytics Modules.
7. **The global is named `prebid`** (configurable), so `pbjs` and the native API can share a page while it migrates.

## What the side-by-side shows

- The native page is about the same length, but it says nothing about price granularity, consent, IDs or currency: those 5 `setConfig` keys left the page.
- The three "request → targeting → refresh" blocks are one `await` each, with no `bidsBackHandler`.
- Video got simpler: the VAST URL comes out of the auction because the Ad Server Module runs inside it.
- The facade fits in about 120 lines for this page. Its only real work is the ad unit → imp conversion and keeping history.

## Forks to react to

- **A. Imp or ad unit?** A pure OpenRTB imp (proposed) vs a thin native ad unit with sugar (`sizes`, `bids[]`). The sugar is easier for page authors; the imp is one shape everywhere.
- **B. Runtime config:** none except `PageConfig` (proposed) vs a native `setConfig` for a fixed list of keys. Many pages set `bidderTimeout` and price granularity per page today.
- **C. Bid history:** results only (proposed) vs a native read-only `pb.bids` store. `render(adId)` and the creative protocol need Core to keep bids by `adId` anyway.
- **D. Applying to the ad server:** an explicit `adServer.apply(result)` (proposed) vs automatic at the end of `auction()`. Explicit keeps the GPT timing control pages rely on.
- **E. Size mapping and labels** (`labelAny`/`labelAll`, `sizeMapping`): page logic, Core feature, or Known Difference? Not covered here.
- **F. Video Providers and outstream renderers:** not covered here. Both bind a player or element to an imp, and the open "outstream renderers" fog decides where.
