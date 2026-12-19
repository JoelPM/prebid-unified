# Migration Shims are frozen translators; ad-server-facing formats stay native

A legacy external contract is supported only through a **Migration Shim**: opt-in Core code that translates the contract, frozen at a named Host version, to and from Prebid Unified's own external contract. The PBS shims run in-process in the Server and Edge bundles, and the `pbjs` facade runs in the Browser bundle. The pipeline itself has no legacy mode. Some formats are fixed in places we can't reach: the `uids` cookie and the sync URLs and macros, the creative postMessage protocol, and targeting key names such as `hb_pb`. Ad-server line items, creatives and third-party redirects depend on them, so they are part of the native contract rather than shimmed. See [Which external contracts get migration shims, and where do they run?](https://github.com/JoelPM/prebid-unified/issues/14).

## Considered Options

- **A compatibility mode inside Core** that follows PBS-Go or PBS-Java behavior in place. This brings the Hosts' disagreements back into the pipeline and doubles parity testing. A translator puts every gap in one place, as a Known Difference.
- **Shims that track upstream.** They would never be finished. A frozen shim gets its parity fixtures from one Host version.
- **A shim service as a separate Deployment part.** It adds a hop and a second admission point to every legacy request.
- **New formats for cookies, creatives and targeting keys, with shims.** Publishers would have to re-traffic line items and creatives, which no migration survives.

## Consequences

- Shimmed: PBS `/openrtb2/auction` (the legacy `ext.prebid`, the union of Go and Java fields), `/openrtb2/amp`, and the `pbjs` publisher-page API, as a facade over a new native Browser API.
- Dropped as Known Differences: `/openrtb2/video`, the admin routes, both Hosts' Operator config formats, and the Prebid.js Vendor Module registration APIs, so unported modules don't run.
- A rejection reaches only External Clients. `/openrtb2/auction` passes the 503 + `Retry-After` + NBR through unchanged, and `/openrtb2/amp` returns 200 with empty targeting and an NBR. Inside the Browser, page code never sees Backpressure.
- Stage Module config takes the PBS execution-plan shape (entrypoint → Stage → ordered groups with timeouts → modules), so a PBS plan converts mechanically at build time.
