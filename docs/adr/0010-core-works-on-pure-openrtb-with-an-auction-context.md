# Core works on pure OpenRTB; everything else lives in the Auction Context

Core's OpenRTB types are `iab-openrtb` (v26, with `iab-adcom` and `iab-native`), pinned to a version. At entrypoint Core parses `ext.prebid` into a typed **Auction Context** and strips it from the request, so the pipeline sees only OpenRTB 2.6 plus community-standard `ext` fields. The Auction Context holds everything that isn't OpenRTB:
- what the auction was asked to do and its config snapshot;
- bidder params per imp, aliases, timings, outcomes and module state;
- Prebid's facts about each bid.

One codec writes `ext.prebid` back out at exitpoint and for Handoffs. See [Which typed OpenRTB model does Core use, and where does non-OpenRTB data live?](https://github.com/JoelPM/prebid-unified/issues/20) and the [model survey](https://github.com/JoelPM/prebid-unified/issues/19).

## Considered Options

- **Keep `ext.prebid` in the request and read it in place**, as PBS-Go's `RequestWrapper` does. Every Stage Module and Adapter would then see and could depend on it, and ADR 0006 already strips it before Adapters run. Write scopes over it would have to be policed path by path.
- **Generate types from IAB's `openrtb.proto`.** That is the only official machine-readable 2.x artifact, but `ext` comes out as protobuf extensions, an awkward shape for JSON.
- **Write our own model.** This adds a second copy to maintain beside the one Prebid.js already uses. `iab-openrtb` ships types only, so if it stalls, forking it costs nothing at runtime.

## Consequences

- **Model upkeep:** a CI check compares `iab-openrtb`'s field coverage with IAB's `openrtb.proto`.
- **Validation:** Server and Edge entrypoints validate every External Client request and every Handoff with a compiled JSON Schema. It covers only the fields Core reads and allows unknown fields. A malformed request is rejected with an NBR code. Browser has only cheap guards, to save bytes.
- **`ext` typing:** Core types the `ext` fields it owns, and the community-standard ones, by intersection. Vendor Modules never augment Core's types. They narrow other `ext` locally and write through Change Sets.
- **Kinds see views, not the Auction Context:** it is internal to Core and never Public API. Each Kind's contract defines a typed, read-only, redacted view of it.
  - The Adapter's view carries the facts that stripping `ext.prebid` hides: ad unit code, calling channel, multibid limit, bidder code or alias, allowed alternate bidder codes, request-level bidder params, and the Browser page view ID and counters.
  - The Stage Module's view adds account ID, entrypoint, channel, ad unit codes, and the bidders and params per imp, plus the module's own state and config.
- **One write into the Auction Context:** a Change Set may remove a bidder from an imp or from the auction, with a `seatnonbid` code, at Stages up to bidder_request. This covers the PBS rules engine, Greenbids and Core rules-based shaping. Nothing else in the Auction Context is writable by modules.
- **Bids:** a bid is a plain OpenRTB `Bid`. Prebid's facts about it live in the Auction Context and are written to `bid.ext.prebid` on output:
  - bidder and seat;
  - original and adjusted price and currency;
  - media type, `adId`, targeting and `meta`;
  - deal tier and expiry.

  The Browser's `PrebidBid` is a view of the same data.
- **One codec** translates between the Auction Context and `ext.prebid`. Entrypoint, exitpoint and Handoffs in both directions use it, and the PBS `/openrtb2/auction` Migration Shim feeds it. Module state and timestamps never cross a Handoff; per-bidder durations do ([ADR 0011](0011-ext-prebid-separates-facts-config-and-handoff.md), which also holds the field mapping).
- **Immutability:** payloads are immutable by type (`DeepReadonly`), and applying a Change Set copies only the parts it touches. Dev and test builds deep-freeze payloads; production builds don't, because of CPU cost at the Edge.
- **Versions:** Core uses 2.6 throughout, and entrypoint upgrades 2.5 locations. The Adapter's Manifest section declares the OpenRTB version its bidder speaks (default 2.6; ports copy PBS's `openrtb.version`, which defaults to 2.5). Core downgrades the request for that bidder before `buildRequests` runs.
