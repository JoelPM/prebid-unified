# ID and RTD Modules return data; Core stores, times and applies it

An **ID Module** implements `getId`, which fetches or refreshes ID data, and `toEids`, a pure mapping to OpenRTB `eids`. An **RTD Module** implements `enrich`, which returns a Change Set. Both are async, get only the Capabilities their Part declares and never learn their Environment. Core owns everything around them: storage, expiry, refresh, priority, delays, consent and Handoffs. See [What are the ID Module and RTD Module contracts?](https://github.com/JoelPM/prebid-unified/issues/28).

```ts
// ID Module
getId({ stored, reason, config, request }) => Promise<IdData | undefined>
toEids(id, config) => Eid[]                                  // pure
onDelete?(…) => RequestDescriptor[]                          // pure

// RTD Module
enrich({ request, config, state }) => Promise<{ changes?, targeting?, state?, analyticsTags?, storage? }>
targeting?({ bids, config, state }) => { [adUnitCode]: KeyValues }   // pure
onEvent?(event) => RequestDescriptor[]                       // pure

// Manifest
idModule:  { sources: ["id5-sync.com"], runWhenValid?, storage: { name, type, expiresDays, refreshSeconds } }
rtdModule: { needsEids?, reusableFor?, hasTargeting?, events? }
// Browser Parts of either Kind: scripts: [origin], globals: [name]
```

## Considered Options

- **Keep Prebid.js's `decode` and its `userId` object** beside `eids`. That is a second, Prebid-only ID format, and only legacy pages and Adapters need it.
- **Make both Kinds Stage Modules**, as PBS does. Storage, expiry, priority and reuse would then be rebuilt in every module.
- **Run ID Modules before RTD Modules always.** It is simpler, but their delays add up, and only RTD Modules that read EIDs need the order.
- **Let an ID Module run only where its storage is.** Every page would then carry the module's code even when a Server does the work.

## Consequences

**ID Modules**
- `reason` is `missing`, `expired`, `refresh`, `consent-changed`, `forced`, or `valid` for a module that declares `runWhenValid` (Prebid.js's `extendId`).
- **Storage.** Core stores the data, expiry, refresh time and consent hash. The Operator sets the storage type, expiry and refresh; the Manifest has defaults. Key names and suffixes are Prebid.js's, so IDs survive a migration. Other keys are declared, read beforehand and written from returned data, as for Adapters. On Server and Edge, writes become `Set-Cookie`.
- **Same EID source twice:** the Operator's priority list decides, then the module that names the source in its Manifest, then config order. An EID already in the request wins unless the list says otherwise.
- **Bidder limits** in config become `eidpermissions` rules.
- **Consent changes in Browser.** If the module is still allowed, `getId` runs again. If `enrichEids` or `accessDevice` is now denied, Core stops using the ID and deletes its stored keys, although access is denied. A CMP deletion signal does the same and calls `onDelete`.
- **`pb.refreshUserIds(codes?)`** forces `getId` and resolves with the new EIDs. A second call joins one in progress. Running auctions keep the IDs they started with.
- **`_pbjs_id_optout`** is honored wherever Core can read it: no ID Module runs and nothing is stored.
- **No static `value` config.** A page with its own ID sends `user.eids`.
- The `pbjs` facade rebuilds `getUserIds()` from EIDs through a frozen table.
- Sending IDs to Google Ad Manager (publisher-provided ID, encrypted signals) belongs to its Ad Server Module.

**RTD Modules**
- `changes` may touch first-party data on `site`, `app`, `dooh`, `user` and `device`, plus `imp` fields and floors. It can't add or remove imps, and `regs` and consent are read-only. An operation may carry `bidders`, which makes it a per-bidder change. It may remove a bidder, with a `seatnonbid` code.
- **Targeting** known before the auction comes from `enrich`. Targeting that depends on bids comes from `targeting`, after winners are picked, and only where the auction started. Config order settles duplicate keys, and Core's `hb_*` keys can't be overwritten.
- **Events** give beacon requests, sent as Deferred Work and gated by `reportAnalytics`.

**Timing**
- Both Kinds start together. An RTD Module with `needsEids` waits for the ID Modules. Each Kind has its own delay budget, and only modules the Operator marks `wait` hold up the auction.
- A late ID is stored for the next auction. A late RTD result is dropped, unless the module declares `reusableFor`, in which case Core keeps it for the page's next auction.

**Scripts**
- `scripts.load(url)` returns the globals the Manifest names and nothing else. Page globals a module reads without loading a script are declared too. Modules that use either are Browser only. This limits what our code touches. It does **not** sandbox the vendor's script, which can do anything on the page.

**Handoffs**
- `handoff.ids` carries the caller's stored data for each ID Module on the Work List, if `transmitEids` allows the receiver. New data returns as `id` in the module's enrichment entry, and the caller stores it as if the module had run locally. RTD targeting returns in the same entry.
- The caller's bundle then needs the module's Manifest data but not its code. Bidders called by the caller don't get that ID in the same auction.
- The pre-deploy check warns about that combination, and about a module with `targeting` assigned only to a receiver.
