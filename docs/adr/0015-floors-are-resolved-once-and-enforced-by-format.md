# Floors are resolved once and enforced by the bid's format and size

Core resolves floor rules once per auction, after processed_auction_request, into plain numbers on the imp: `imp.bidfloor`, `{media}.ext.bidfloor` and `banner.format[].ext.bidfloor`, each with its `bidfloorcur`. Prebid.js already sends these `ext` fields to bidders and to PBS, so Core treats them as community-standard. Those numbers are what Adapters read, what crosses a Handoff and what a bid is checked against. A bid must meet the floor for its own size, then its media type, then `imp.bidfloor`. See [How do floors work per size and per format?](https://github.com/JoelPM/prebid-unified/issues/29).

## Considered Options

- **A separate `floors` input for Adapters**, as in the Adapter prototype. It duplicates what the imp can already carry and would need its own field in a Handoff.
- **Send the rules across a Handoff and let the receiver re-run them.** Rule sets can be large, and skip rate, model choice and enforcement rate are random, so the two sides could disagree within one auction.
- **Enforce `imp.bidfloor` alone**, as PBS-Go does. A multi-format imp then has one floor for every format.
- **Work out a constant factor from a page's adjustment function** and send that. It is wrong for any function that isn't a constant factor.

## Consequences

**Rules**
- **Sources, in order:** a successful fetch, then `ext.prebid.floors` from the page or External Client, then the static set in config. If nothing matches, an `imp.bidfloor` already on the imp stands and is enforced, which is how an RTD or Stage Module can supply a floor. A `null` rule means deliberately no floor.
- **Schema:** version 2, shared by Prebid.js and PBS. The `pbjs` facade upgrades version 1 and rules on ad units. Fields are the union of the Hosts' in every Environment: `siteDomain`, `pubDomain`, `domain`, `bundle`, `channel`, `mediaType`, `size`, `gptSlot`, `adUnitCode`, `country`, `deviceType` and user ID tiers. A field with no value matches only `*`.
- **Custom fields** are data: `imp.ext.prebid.floors.fields`. The facade calls a page's `additionalSchemaFields` functions once per imp.
- **Fetching:** the Operator lists allowed floor provider origins in `build`. Page config or an Account may set any URL on them; a request to a Server or Edge can't set one. Server and Edge fetch in the background and never delay an auction. Browser waits up to `floors.auctionDelay`.

**Numbers**
- **`imp.bidfloor` is the lowest floor on the imp**, so a bidder that reads only that number isn't told a floor above what some format would accept.
- **Adapters opt in** with `granularFloors: true` in the Manifest. For the rest Core strips the `ext` floors. Core converts them all to `floorCurrency`.
- **Enforced versus signalled.** The enforced floor is unadjusted, and it is the one that crosses a Handoff. Whoever calls the bidder divides it by that bidder's adjustment just before `buildRequests`, then compares the adjusted bid with the enforced floor. Bidders in `noSignalBidders` are sent no floor but are still held to it.
- **A size nobody requested** is held to its media type's floor.

**Handoffs**
- `ext.prebid.floors` carries `resolved` instead of rules: `{ skipped, enforce, enforceDeals, enforceBidders, noSignalBidders, provider, model, skipRate, location, fetchStatus }`. If it is present the receiver runs no rules, even when floors were skipped. The enforcement rate is rolled once, into `enforce`.
- Each resolved floor carries its `rule` and `ruleValue`, so the receiver can report them. Core strips both before Adapters run.
- If the caller has no floor data, the receiver resolves for the bidders it calls, and the caller's own bidders have no floor.

**Page adjustment functions**
- Declarative `bidAdjustments` are the recommended form. A page function is Browser only, set through a native verb the `pbjs` facade forwards to.
- Each bid is priced in exactly one place. For bidders with a function the Handoff lists them in `handoff.callerpriced`: the receiver converts their bids to the request currency but neither adjusts nor floors them, and Browser does both.
- Their signalled floor crosses as an imp-level patch, computed with the page's inverse function or, without one, estimated from the adjustment function as Prebid.js does. The receiver sends it unadjusted.

**Reporting**
- `bid.ext.prebid.floors` keeps PBS's fields and is filled in by the side that enforces. A rejected bid is in `seatnonbid` as 301, or 304 for a deal, with the same object.

**Known Differences**
- Prebid.js: `imp.bidfloor` is the lowest floor, not the wildcard rule's; bids are checked against resolved numbers, not by re-running rules; custom field functions can't read the bid response or vary by bidder.
- PBS: enforcement is by format and size.
- PBS-Go: a request can't set the fetch URL.
