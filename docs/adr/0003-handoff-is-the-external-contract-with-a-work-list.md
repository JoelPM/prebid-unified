# A Handoff is the external auction contract with an explicit Work List

A **Handoff** uses the same wire contract External Clients use: an OpenRTB 2.6 BidRequest/BidResponse over HTTP with a Prebid Unified `ext.prebid` namespace. It is not a separate internal protocol. The caller sends an explicit **Work List** (the bidders to call, with params, and the modules to run). The receiver runs only what is on the list and has in its bundle, and returns an outcome for every bidder and every module it didn't run. A Handoff only happens within one Deployment; calling another Operator's Server is an External Client call over the same wire. See [What is the Handoff contract between Environments of a Deployment?](https://github.com/JoelPM/prebid-unified/issues/13).

## Considered Options

- **A separate internal Handoff protocol.** Free to change, since both ends are built from one Deployment config, but that means two entrypoint parsers, two sets of parity tests and two contracts for the PBS shim to target, and External Clients such as Prebid Mobile would miss "return every bid" and "who wasn't called".
- **The receiver derives its modules from a shared Deployment version.** This needs no Work List, but Browser bundles sit in page caches for hours while Edge and Server roll forward. Version skew would then silently run a module on both sides or on neither. With a Work List, skew shows up as "not done", which the caller already handles through fallback.

## Consequences

- **Exactly one side per auction.** The receiver runs only what is on the Work List and reports the rest. A whole-Handoff rejection (HTTP 503, `Retry-After`, an OpenRTB no-bid body with NBR) moves all of the work back to the caller.
- **One outcome per bidder.** Each bidder handed off gets bid, no-bid, error, timeout, rejected at a Stage, or not called (overloaded / Platform limit, no retry-after). "Not called" is ADR 0002's Backpressure list.
- **A mid-auction rejection triggers a fallback pass.** The caller runs its fallback ID and RTD Modules on a copy of the request, then bidder_request onward for the bidders that came back. processed_auction_request doesn't run twice. The open circuit breaker makes later auctions in the retry-after window decide up front.
- **Per-bidder differences travel as a JSON Merge Patch per bidder** on a base request, so redactions made on the caller's side hold on the receiver's side.
- **Trust comes from authentication, not from the Work List.** Browser callers are never trusted. Edge → Server Handoffs are authenticated with a Deployment-scoped credential, and only then are Edge-asserted IP, geo, user agent and forwarded cookies trusted. Consent travels in standard OpenRTB fields and every Environment enforces it itself.
- **Handoffs chain** (Browser → Edge → Server). Outcomes compose, and anything a middle hop can't take on goes further up as "not done".
