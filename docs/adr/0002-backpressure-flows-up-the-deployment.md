# Backpressure flows up the Deployment

When a Server or Edge Environment can't take on more work, it doesn't degrade auctions. It applies **Backpressure**: it rejects the Handoff with a retry-after, and the caller takes the work on itself, running whatever modules the Deployment also assigns to the caller's Environment (its **Fallback Environment**). Work moves up from Server to Edge to Browser until it reaches an Environment that can run it. External Clients have no fallback, so for them a rejection means no bids. We chose this because degrading under load makes revenue depend on load and can't be tested for parity, while plain rejection throws away bids that an upstream Environment could still have fetched. See [How does the Server Environment use every core and shed load?](https://github.com/JoelPM/prebid-unified/issues/12).

## Considered Options

- **Degrade under load** (shrink `tmax`, call fewer bidders, skip RTD/ID Modules). Auction outcomes then depend on load, and parity can't be tested.
- **Reject only.** Simple, but upstream Environments that could have called the same bidders never do.
- **Graded load hints on successful responses.** The caller has to guess how much to take on, and this is hard to test. The signal is binary plus a retry-after instead.

## Consequences

- **Fallback is opt-in and checked before deploy.** An Operator assigns a module to a preferred Environment and a Fallback Environment. The pre-deploy Capability check confirms the fallback bundle can run it. Fallback can't reach a module that isn't in the caller's bundle.
- **Platform limits use the same mechanism.** When Edge's request scheduler can't fit every assigned bidder into `tmax` (Cloudflare's 6 concurrent connections, Fastly's 32 backend requests), the Handoff response lists the bidders it didn't call, and the caller calls them if it can.
- **Callers keep a local circuit breaker** for the retry-after window: per page in Browser, per isolate in Edge, per process in Server. It is never shared through key/value.
- **Within the Server, admission is per process, and the policy is in Core.** The Platform Binding supplies the load signal. Readiness turns false while shedding, so infrastructure (the load balancer, the autoscaler) gets the same signal. Horizontal scaling is the main capacity strategy, and admission absorbs spikes until it catches up.
