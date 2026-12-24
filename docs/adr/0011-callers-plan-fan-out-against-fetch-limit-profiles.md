# Callers plan fan-out against each Platform's Fetch Limit Profile

Every fetch Core makes for an auction goes through one Core scheduler, in every Environment: Adapter request descriptors, ID, RTD and Stage Module fetches, cache writes, Analytics Module delivery and `onEvent` beacons. Each Platform Binding declares a **Fetch Limit Profile** as data: how many fetches can be open at once, how many one execution may make, and how deadlines are enforced. Core owns the policy that applies it, and Vendor Modules never see it. Because a Handoff response arrives only when the receiver's auction ends, the **caller plans**: it knows the receiver's Platform from the Deployment, hands off only the work the receiver's profile can take, and calls the rest itself from the start. The receiver's "not called: Platform limit" outcome ([ADR 0002](0002-backpressure-flows-up-the-deployment.md)) remains, but only as a safety net. To plan, callers need to know how many fetches each module makes, so every Manifest declares a **Request Rule**. See [How does Core schedule bidder fetches under each Platform's fan-out limit?](https://github.com/JoelPM/prebid-unified/issues/22).

## Considered Options

- **The receiver decides, as ADR 0002 first read.** It's simple, but a spilled bidder reaches the caller only when the Handoff returns, with almost none of `tmax` left to call it.
- **The receiver streams an early "won't call these" message.** It fixes the timing, but it needs a streaming addition to the one wire contract ([ADR 0003](0003-handoff-is-the-external-contract-with-a-work-list.md)) that External Clients would also have to handle.
- **Modules call the fetch Capability directly, with only bidders scheduled.** Then an ID Module or a beacon spends one of Fastly's 32 backend requests without the scheduler knowing.
- **No Request Rule: plan one fetch per bidder.** Today's Adapters send anything from one request per auction (IX, OpenX, PubMatic) to one per imp per media type (Smaato), so plans would be routinely wrong on capped Platforms.

## Consequences

- **Fetch Limit Profiles:**
  - **Cloudflare Workers:** 6 open at once per invocation, with a slot freed when response headers arrive.
  - **Fastly Compute:** 32 per execution.
  - **Node and Browser:** no caps.
  - Where Platform behavior is undocumented, the profile takes the strictest reading: Fastly's 32 is a total, and Deferred Work counts toward both limits. The parity/perf harness confirms the real behavior. If the real limits are looser, only the numbers change.
- **Request Rule:** each Manifest Part declares how many fetches the module makes per auction.
  - **Adapters** pick from a closed list: one per auction, one per imp, one per imp per media type, chunks of N imps, or unbounded. Planning counts an unbounded Adapter as one per imp per media type.
  - **Other Kinds** declare a fixed maximum per auction.
  - **For now, a mismatch is only a warning.** Core still sends descriptors beyond the rule, records a warning outcome, and the parity harness reports each mismatch. A later Public API version will enforce the rule by dropping the extras with an error outcome.
  - This settles the "fetch counts per auction" item [ADR 0006](0006-adapters-are-pure-functions-over-openrtb.md) left open.
- **Ordering where fetches are scarce:**
  - Bidders whose planned count is a single request come before those needing several. Operator bidder priority orders bidders within each tier, and the order is random per auction among the rest, as in every Host.
  - This order applies to caller planning, to budget admission and to queue order. On Platforms with no caps every fetch starts at once.
  - Multi-request bidders therefore tend to stay with the caller.
- **Budget on a Platform that caps fetches per execution:**
  - First reserve the declared maximums of the non-bidder modules assigned to that Environment. Bidders get the remainder and never borrow from the reserve.
  - The pre-deploy check fails if the reserve leaves fewer bidder fetches than the Operator says it needs.
  - If the budget still runs short at run time, a bidder is admitted **all or nothing**: either all its planned descriptors are sent or its outcome is "not called: Platform limit". It is never partly sent.
- **Concurrency caps (Cloudflare):**
  - A caller hands off only as many bidder fetches as there are free slots in the bidder phase. The Operator may allow a planned queue depth on top of that.
  - Inside a receiver serving an External Client, which can't take work back, overflow queues in order. A queued fetch starts only while its remaining time is at least the minimum bidder window.
- **One deadline per auction,** derived from `tmax`:
  - Each bidder's request carries its remaining time minus a network buffer and the response-preparation time, as in PBS-Go's `tmax_adjustments` and PBS-Java's timeout resolver. A bidder below the minimum bidder window is skipped with a timeout outcome.
  - These values are Deployment/account config with shipped defaults, lockable under [ADR 0009](0009-config-is-overridable-at-runtime-unless-locked.md). The spec states no numbers.
  - Platform Bindings enforce the deadline. They abort where `AbortSignal` exists. Fastly can't cancel a fetch, so its Platform Binding abandons it at the deadline and gives each dynamic backend a `firstByteTimeout` ceiling taken from the Deployment's maximum `tmax`.
  - Deferred Work has its own deadline after the response.
- **Fastly dynamic backends:**
  - One per host, with a name and settings that stay the same, so connections pool.
  - Dynamic backends are limited to 200 in use at once across a service, and going over that **stalls** the sandbox instead of failing. So the pre-deploy check counts fixed and templated origins, plus an Operator-declared bound on distinct hosts for each wildcard origin, and fails past a safe share of 200.
- **The scheduler doesn't count CPU.** Per-Environment CPU budgets are checked by the perf harness before deploy, so outcomes don't depend on machine speed, for the same reason ADR 0002 rejected degrading under load.
- **Known Differences:**
  - Prebid.js's `maxRequestsPerOrigin` queue of whole auctions is dropped.
  - Prebid.js's full timeout per request becomes a per-auction deadline.
  - PBS-Java's secondary bidders aren't supported yet. They're wanted later, and the scheduler leaves room for a per-bidder await policy.
