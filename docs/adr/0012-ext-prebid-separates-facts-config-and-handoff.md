# `ext.prebid` separates request facts, config and Handoff work

The native `ext.prebid` has one place for each kind of data: facts about the request at the top level, Config Overrides in `config`, per-bidder differences in patches, and everything only a Handoff needs in `handoff`. A PBS field name survives only where its meaning is unchanged and its shape is the same or a superset. Everything else gets a new name, and the `/openrtb2/auction` Migration Shim translates. The native contract has its own versioned route, so it never has to guess which dialect it received. See [What goes in the ext.prebid Handoff fields?](https://github.com/JoelPM/prebid-unified/issues/21).

```jsonc
// request
imp[].ext.prebid: { bidder: {code: params | params[]}, imp: {code: patch}, adunitcode, floors: { fields }, storedrequest, passthrough }
ext.prebid: {
  handoff: { modules: [code], ids: { code: storedData }, callerpriced: [bidder] },
  bidderpatch: [{ bidders, patch }],
  config: { … },
  channel, bidderparams, pageview: { id, counters }, storedrequest, passthrough, debug, trace,
  floors,                                    // rules, or { resolved } in a Handoff
  data: { eidpermissions }
}

// response
seatbid[].bid[].ext.prebid: { bidder, bidid, type, meta, origprice, origcur, … }
ext.seatnonbid: [{ seat, nonbid: [{ impid, statuscode }] }]
ext.responsetimemillis: { bidder: ms }
ext.prebid: {
  configrejected: [{ key, reason }],
  handoff: {
    undone: { bidders: [{ code, reason }], modules: [{ code, reason }] },
    ran: [{ code, version }],
    enrichment: [{ module, ortb2, bidders?, id?, targeting? }]
  }
}
```

## Considered Options

- **Extend PBS's `ext.prebid` in place.** It is familiar, but config stays scattered over some fifteen fields, each with its own shape, and per-bidder differences over four. A familiar name with a changed meaning is worse than a new name.
- **A second bidder list in the Work List.** It could contradict `imp.ext.prebid.bidder`, so bidders stay there and only modules are listed in `handoff`.
- **One Merge Patch per bidder over the whole request** (ADR 0003 as first written). A Merge Patch replaces arrays whole, so changing one imp or removing one EID would resend all of them.
- **Let the caller infer from `seatnonbid` codes what to take back.** A 2xx code covers both a privacy block, which must not be retried, and overload, which should be.

## Consequences

- **`handoff` makes the call a Handoff.** `modules` holds Manifest codes, including assignable Core features. Empty means run none, apart from any a Delegate's own config requires. Without `handoff` the receiver runs what its own config says, and the response has no `handoff` block.
- **Per-bidder differences** are Merge Patches. `bidderpatch` entries are shared by bidders with the same patch and may not touch `imp`. Imp-level patches sit in `imp.ext.prebid.imp.{bidder}`. EID permissions stay a rule, so they also cover EIDs the receiver adds. The receiver applies patches after its own ID and RTD Modules, so the caller's values win. Privacy redactions aren't patches: they cross as rules ([ADR 0014](0014-privacy-is-gates-that-only-deny.md)). The cost is that a patch carrying an array, such as `user.eids`, discards what the receiver added to it for that bidder. If a patch can't be applied, the bidder isn't called.
- **A bidder's params may be an array**, for several placements on one imp. Outcomes stay one per bidder per imp.
- **`config`** takes the same native keys as `pb.configure()`. Dropped keys are reported in `configrejected` to any caller, External Clients included. PBS's `nosale` maps to config that loosens privacy enforcement, so it never affects a Handoff, and an External Client may use it only where the Operator opened that key ([ADR 0014](0014-privacy-is-gates-that-only-deny.md)).
- **`seatnonbid`** is always returned, at the IAB location with IAB codes. A Stage rejection names its Stage in `nonbid.ext.prebid`.
- **`handoff.undone` is the only thing a caller acts on.** Bidder reasons are `overloaded`, `platform-limit` and `not-available`. A bidder is undone as a whole or not at all. It also gets a `seatnonbid` entry with code 200, which the caller's own outcome replaces if it runs the bidder.
- **Enrichment** has one entry per module, derived from its Change Set, with only what it added. The caller can gate Device Storage writes per module. An ID Module's entry may carry `id`, new data for the caller to store, and an RTD Module's may carry `targeting` ([ADR 0016](0016-id-and-rtd-modules-return-data-and-core-does-the-rest.md)). Removals and overwrites aren't reported, and anything the receiver may not share with the caller is left out ([ADR 0014](0014-privacy-is-gates-that-only-deny.md)).
- **The receiver finishes the bids it returns:** currency, adjustments and floors, never repeated by the caller. The exception is bidders in `callerpriced`, whose bids the caller adjusts and floors itself ([ADR 0015](0015-floors-are-resolved-once-and-enforced-by-format.md)). In a Handoff it picks no winners and computes no targeting. `bid.ext.prebid.bidder` is the Work List code, since `seat` may be an alternate bidder code.
- **Chained Handoffs give one flat result.** A middle hop merges the results below it with its own, after removing what it took back.
- **Shim mapping.** Into `config`: `targeting`, `adservertargeting`, `currency`, `bidadjustments`, `bidadjustmentfactors`, `aliases`, `aliasgvlids`, `multibid`, `alternatebiddercodes`, `biddercontrols`, `cache`, `events`, `analytics`, `macros`, `supportdeals`, `nosale`. Into patches: `bidderconfig`, `schains`. `floors` splits: rules stay in `ext.prebid.floors` as auction input, and settings go into `config.floors` ([ADR 0013](0013-operator-config-is-one-key-tree-in-layers.md)). PBS fields not named in this ADR are settled with the shim's Known Differences.
