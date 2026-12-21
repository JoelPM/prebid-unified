# A page is an in-process External Client; its ad units are OpenRTB imps

A page calls the Browser bundle the way an External Client calls a Server: `auction()` takes the page's part of an OpenRTB request and returns every accepted bid, Core's winner and targeting per ad unit, one outcome per bidder and the Ad Server Module's output. These are the same bids and outcomes a Handoff returns. An **Ad Unit** is an OpenRTB imp: `imp.id` is the ad unit code and bidders sit in `imp.ext.prebid.bidder`, as in PBS. Beside `auction()`, the page gets only Browser verbs: `render`, `adServer.apply`, `track`, `on`, `userIds`, `consent` and `newPageView`. What Prebid.js puts behind `setConfig` is Deployment config, fixed at build. See [What API do pages call in the Browser?](https://github.com/JoelPM/prebid-unified/issues/18) and the [prototype](https://github.com/JoelPM/prebid-unified/tree/prototype/browser-api/prototype/browser-api).

## Considered Options

- **A native ad unit with sugar** (`code`, `sizes`, `bids[]`) that Core converts to an imp. It is easier to write by hand, but Core would own a second shape that only the Browser uses. The Prebid.js shape now lives only in the `pbjs` facade.
- **A native `setConfig` for a fixed list of keys** (timeout, price granularity, …). That brings runtime config back beside the Deployment, so the Capability check and the bundle could no longer know what runs. Pages change only what the Deployment lets them change.
- **A read-only bid store** (`pb.bids`). Core keeps bids by `adId` internally for `render` and the creative protocol, but history queries such as "highest unused bid" are facade state.
- **Applying targeting automatically at auction end.** Pages rely on controlling GPT timing, as with `setTargetingForGPTAsync`, so `adServer.apply(result)` stays explicit.

## Consequences

- ADR 0006's "convert ad units to OpenRTB in Browser" now happens in the `pbjs` facade only. Native pages already send imps.
- **Page Config** (under revision in [Which config may page code change at runtime?](https://github.com/JoelPM/prebid-unified/issues/25): dropping most `setConfig` breaks the `pbjs` Migration Shim): the page may set request defaults (first-party data, including per-bidder FPD) and the keys its Deployment declares page-overridable. The build emits typed `BidderParams` and `PageConfig` from the Deployment's Manifests, so a wrong param type fails to compile. Page-supplied consent is ignored, and only `regs.coppa` is honored.
- **One event catalogue** (14 events, e.g. `auctionStart`, `bidderDone` with an outcome status, `bidAccepted`, `bidWon`, `renderFailed` with a reason) serves page listeners and Analytics Modules through the Public API. The ~40 `pbjs` events map onto it in the facade.
- `auction()` never rejects for Backpressure: the Deployment falls back on its own (ADR 0002).
- The global defaults to `prebid` and its name is Deployment config, so the `pbjs` facade can sit beside it while a page migrates.
- **Size mapping is split.** The page fits sizes to its viewport (it builds `banner.format` per auction, as it does for GPT's `sizeMapping`). Which ad units and bidders run on which device is Operator policy, and belongs with rules-based shaping in Core, keyed on OpenRTB device fields so it works in every Environment. The facade translates `sizeMapping` to the first and labels to the second.
