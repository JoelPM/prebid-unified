# Stage Modules return Change Sets as data

A **Hook** returns its changes as a **Change Set**, which is a list of RFC 6902-style operations (`add` / `replace` / `remove` on a path into the Stage's payload). Vendors build the list with typed helpers. The Hook does not return a function that rewrites the payload. Because Core can read every operation, it can scope writes per Stage, refuse any operation that would create a bid, drop operations an activity denial forbids, apply a parallel group's results in plan order, and tell Analytics Modules and debug output which module changed what. See [What is the Stage Module contract?](https://github.com/JoelPM/prebid-unified/issues/17).

## Considered Options

- **A pure updater `(payload) => payload`**, which is what PBS-Go's mutation closures and PBS-Java's `PayloadUpdate` do. It is simpler to write, but Core can't see what changed. Write scopes and attribution would then mean diffing whole payloads, and a parallel group could only be merged by running the closures one after another.
- **A Core builder object that records operations.** This is the same data hidden behind a stateful API, and it is harder to test from fixtures.

## Consequences

- A Hook returns one value: `{ changes?, reject?, state?, analyticsTags?, errors?, warnings?, debug? }`. It is async and gets only the Capabilities its Part declares. It reads Device Storage only through declared keys and never learns which Environment it runs in.
- **Write scope per Stage.**
  - `regs` and the consent strings are read-only everywhere.
  - No operation may add a bid.
  - bidder_request may remove imps but not add them.
  - auction_response may change targeting and `ext` but not the winners.
  - Core drops out-of-scope operations and records an outcome; it does not fail the module.
- **Rejection** is allowed only at Stages 1–6. At Stages 1–3 it ends the auction with an OpenRTB NBR code. At Stages 4–6 it drops that bidder or response with a `seatnonbid` code. At all_processed_bid_responses, removing a bid is a change that carries a `seatnonbid` code.
- **Groups.** Every Hook in a group sees the same snapshot. Core applies their operations in plan order, and if two touch the same path the later one wins with a conflict outcome. Any rejection discards the group's changes and skips the rest of the Stage. If a Hook times out or throws, its result is discarded and the auction continues.
- **Module state** is an immutable value, returned in place of PBS's mutable `ModuleContext`. It forks per bidder at Stages 4–6 and is never merged back, and it never crosses a Handoff.
- **The Stage Plan** keeps the shape of PBS's execution plan: Stage → groups `{timeout_ms, hook_sequence: [{module_code, hook_impl_code}]}`. Its top level is the entry an auction came in through (native, the `/openrtb2/auction` shim, the `/openrtb2/amp` shim, Browser `requestBids`, Handoff receiver) rather than an endpoint. It is set per Environment, with an optional per-account override. Hook codes are PBS `hook_impl_code`s.
