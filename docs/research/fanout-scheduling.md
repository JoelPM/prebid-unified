# Facts for scheduling outbound fetches under Platform limits

Research behind [How does Core schedule bidder fetches under each Platform's fan-out limit?](https://github.com/JoelPM/prebid-unified/issues/22) and [ADR 0011](https://github.com/JoelPM/prebid-unified/blob/main/docs/adr/0011-callers-plan-fan-out-against-fetch-limit-profiles.md). This throwaway branch is never merged.

It adds to [`docs/research/edge-platforms.md`](https://github.com/JoelPM/prebid-unified/blob/research/edge-platforms/docs/research/edge-platforms.md) without repeating it.

**Sources:**
- Web pages were checked on 2026-12-22.
- Local read-only clones:
  - Prebid.js `c5304743b` (2026-11-30)
  - prebid-server (Go) `0f7916bfd` (2026-11-19)
  - prebid-server-java `59b06c91c` (2026-11-30)
- `fastly/js-compute-runtime` citations refer to tag 4.4.2, commit `e3c82c1` (2026-12-02).

"Unknown" means no primary source settles it.

## 1. Fastly Compute: the 32 backend requests

- **Total or concurrent: unknown.** The limits page lists only "Maximum number of backend requests | 32 (10 for trial accounts) | per execution". It defines an execution as "a single instance of a Compute program being executed". Source: https://docs.fastly.com/products/compute-resource-limits (last updated 2026-12-03). The error wording, "maximum allowable number of backend requests per execution", reads like a per-execution total.
- **Fetches after the response (`waitUntil` / after `respondWith`): unknown.** No doc says whether they count. They run in the same execution, so they presumably do, but that is an inference.
- **The 33rd request: a non-fatal error.**
  - The error is "The sandbox reached the maximum allowable number of backend requests per execution." Its diagnostic is `{"diagnostic":"instance_limit","limit":"backend_requests"}`. The SDK call returns an error the code can catch, and the sandbox is not terminated. Source: https://www.fastly.com/documentation/reference/compute/errors
  - The JS runtime turns host error 13 (`FASTLY_HOST_ERROR_LIMIT_EXCEEDED`) into a thrown "Limit exceeded error" (`runtime/fastly/host-api/fastly.h:113-118`, `host_call.cpp:137-142`).
  - Whether `fetch()` surfaces it as a rejected promise or a synchronous throw is unknown without a test.

## 2. Fastly Compute: dynamic backends

- **The limit counts backends in use at once, and going over it blocks rather than fails.**
  - The errors reference says the service "exceeded the limit on the number of dynamic backends it can use concurrently" across all its active sandboxes.
  - It also says: "Unlike other limits that return an immediate error code, this operation blocks execution." The sandbox pauses until a slot frees.
  - Source: errors reference above.
- **Count and scope:**
  - 200 per service (limits page above).
  - Registrations are made "at the node level". A later request on the same node "within a short, undisclosed timeframe" may reuse one.
  - Source: https://www.fastly.com/documentation/guides/integrations/backends/
- **Names:**
  - Registering the same name with identical settings succeeds. The same name with any changed setting is a collision and fails, "even if it points to the same target URL" (backends guide).
  - The JS docs say a name must not match "any other dynamic backends built during a single execution" (`documentation/docs/backend/Backend/Backend.mdx:31`).
- **One backend per hostname at request time: yes.**
  - With no `backend` option, "a backend will be automatically created by extracting the protocol, host, and port from the provided URL" (`documentation/docs/globals/fetch.mdx:48`). Explicit `new Backend({...})` also works.
  - Fastly warns: "DO NOT pass unvalidated user input directly to the backend registration function" (backends guide).
- **Latency or cost of creating one per request: unknown.**
- **Pooling:** connection pooling across sessions is on by default ("dontPool … By default, pooling is enabled", `Backend.mdx:52-57`). It applies only when the name and settings are identical, so stable names matter for warm connections.

## 3. Fastly Compute: timeouts and cancellation (JS SDK)

- **Per-backend options** on `new Backend()` (`Backend.mdx:40-51`):
  - `connectTimeout` and `firstByteTimeout`, both in ms. If exceeded, "the connection is aborted and a 503 response will be presented instead".
  - `betweenBytesTimeout`: if exceeded, "the response received so far will be considered complete".
  - Defaults can be set with `setDefaultDynamicBackendConfig()` (`documentation/docs/backend/setDefaultDynamicBackendConfig.mdx`).
- **The code contradicts the docs' "503 response".**
  - On a send error, `process_pending_request` raises a `DOMException` "NetworkError" and rejects the fetch promise (`runtime/fastly/builtins/fetch/request-response.cpp:636-640`).
  - The send-error details include `connection_timeout` and `http_response_timeout` (`host_api.cpp` ~4205-4330).
  - So expect a rejection, not a 503 Response. Confirm with a test.
- **No AbortSignal and no cancellation.**
  - `runtime/fastly/builtins/abort.cpp:3-5` says: "we don't support aborting fetches yet, so we don't build the abort builtin at all." AbortSignal is stubbed, and `is_aborted` always returns false.
  - `signal` is commented out in `types/globals.d.ts:1418-1419`.
- **Abandoned fetches still cost something.**
  - A sandbox waiting on pending requests still uses memory and wall-clock time ("the sandbox stays active while waiting on I/O", errors reference).
  - Whether an abandoned fetch gives back its backend-request count: unknown.

## 4. Cloudflare Workers: the 6 connections

- **A slot frees when response headers arrive.**
  - "Once response headers arrive for a connection, it no longer counts toward the six-connection limit." Reading the body doesn't matter.
  - A seventh request "is queued until one of the existing connections receives its response headers". It does not fail.
  - Counted: `fetch`, KV, Cache, R2, Queues send, TCP `connect` and outbound WebSockets. Service bindings share the limit.
  - Source: https://developers.cloudflare.com/workers/platform/limits/ (modified 2026-12-22).
- **Changed on 2026-04-09.**
  - Before that, a slot was held "for the entire lifetime of each connection, including while reading the response body".
  - The old runtime also cancelled stalled connections ("Response closed due to connection limit").
  - Source: https://developers.cloudflare.com/changelog/post/2026-04-09-relaxed-connection-limiting/
- **Bodies:** the docs still recommend `response.body.cancel()` on unneeded responses, but now only "to free memory".
- **`ctx.waitUntil` fetches: unknown** whether they share the 6. Source: https://developers.cloudflare.com/workers/runtime-apis/context/ (2026-12-22).
  - `waitUntil` has a 30 s budget shared by all `waitUntil` calls in a request. Promises still pending after it are cancelled.
- **AbortSignal works.** The `signal` option means "the request can be canceled by triggering an abort on the corresponding AbortController". Source: https://developers.cloudflare.com/workers/runtime-apis/request/ (2026-12-22).
  - Whether aborting a fetch that is still waiting for headers frees its slot: unknown.

## 5. Prebid.js

- **`bidderSequence`:**
  - The options are `'random'` and `'fixed'`, and the default is `'random'` (`src/config.ts:39-46`, `:64`). Invalid values are ignored with a warning (`src/config.ts:165-171`).
  - Only client-side bidders are shuffled (`src/adapterManager.ts:637-639`).
- **Dispatch order:**
  - S2S calls go first, then client bidders (`src/adapterManager.ts` ~890-893).
  - `yieldAll` runs them one after another on the main thread, optionally yielding between them (`src/utils/yield.ts:46-67`).
  - Nothing awaits between calls, so all requests are in flight together.
- **No concurrency cap per bidder request.**
  - The only cap is `maxRequestsPerOrigin`, default `MAX_REQUESTS_PER_ORIGIN = 4` (`src/auction.ts:57`, `:447`). It queues a whole auction when outstanding requests to a known origin would exceed the cap.
  - Bidders with `alwaysHasCapacity` are exempt unless `forceMaxRequestsPerOrigin` is set (`src/auction.ts:440-480`).
- **Timeouts:**
  - Each bidder's request gets the full auction timeout (`src/auction.ts:249`, `:411-434`; `src/adapterManager.ts:865`). S2S gets the same value (`adapterManager.ts` ~800-801).
  - Each request gets its own `AbortController` plus a `setTimeout(timeout)` that starts when that request is made (`src/ajax.ts:12-20`, `:160-163`).
  - The auction's own deadline is a separate timer (`src/auction.ts:300`). So a request may be aborted after the auction has already closed, and nothing computes remaining time per request.

## 6. PBS-Go and PBS-Java

### PBS-Go

- **Fan-out:**
  - One goroutine per bidder (`exchange/exchange.go:741-809`).
  - Several requests from one Adapter each get their own goroutine (`exchange/bidder.go:241-253`).
- **Order:** dispatch is not deliberately ordered.
  - `randomizeList` shuffles the bidders, but only after bidding (`exchange/exchange.go:1485-1486`).
  - No bidder priority config was found.
- **Connection pool:**
  - `http_client.max_connections_per_host` defaults to 0 (unlimited). `max_idle_connections` is 400 and `max_idle_connections_per_host` is 10 (`config/config.go:983-990`; `router/router.go:150-153`).
  - An optional throttle, off by default, returns `BidderThrottled` based on how long a request waits for the pool (`config/config.go:142-152`, `:991-995`; `exchange/bidder.go:577`, `:745`).
- **Timeouts:**
  - The deadline is `start + min(tmax, auction_timeouts_ms.max)`, with `default` used when tmax is 0. Both settings default to 0, meaning unlimited (`endpoints/openrtb2/auction.go:212-216`; `config/config.go:248-261`, `:955-956`).
  - It is cut by `cache.expected_millis` (default 10) when caching is needed (`exchange/exchange.go:702-707`; `config/config.go:960`).
  - All bidders share that deadline's context (`exchange/bidder.go:615`).
- **`tmax_adjustments`** (off by default; `config/config.go:1295-1298`, `:1426-1442`):
  - The bidder's tmax is `remaining − bidder_network_latency_buffer_ms − pbs_response_preparation_duration_ms`, written into its request (`exchange/tmax_adjustments.go:56-63`).
  - A bidder is skipped with `TmaxTimeout` when the remaining time is below `bidder_response_duration_min_ms` (`exchange/bidder.go:605-612`, `:835-842`).
- **Timeout notifications** get their own 200 ms context (`exchange/bidder.go:673`).

### PBS-Java

- **Fan-out:** one future per bidder, all started at once (`ExchangeService.java:1146-1152`). The bidder list is shuffled (`ExchangeService.java:689`).
- **Secondary bidders:**
  - The auction waits only for primary bidders. Bidders in `ext.prebid.secondarybidders` or the account's `auction.secondary-bidders` aren't awaited, and whatever has finished is used (`ExchangeService.java:1154-1160`, `:1344-1372`).
  - PBS-Go has nothing like it.
- **Connection pool:** Vert.x `setHttp1MaxSize(max-pool-size)` defaults to 4000, and `connect-timeout-ms` to 2500 (`ServiceConfiguration.java:675-687`; `application.yaml:77-81`). That the size is per destination is a reading of Vert.x.
- **Timeouts:**
  - The auction timeout is `min(tmax, biddertmax.max)` (`Ortb2RequestFactory.java:471-474`).
  - The bidder's tmax is `max(biddertmax.min, tmax × biddertmax.percent/100 − elapsed − tmax-deduction-ms − tmax-upstream-response-time)` (`TimeoutResolver.java:35-49`; `ExchangeService.java:1254-1265`).
  - Defaults are min 50, max 5000, percent 100 and upstream response time 30 (`application.yaml:109-113`). The per-bidder deduction comes from bidder config (`BidderConfigurationProperties.java:54`).
  - The HTTP timeout is the remaining time minus the upstream response time (`ExchangeService.java:1267+`; `HttpBidderRequester.java:198`).

## 7. Chrome

- **HTTP/1.1:** up to 6 connections per host. The pool's soft cap is 256. Source: https://chromium.googlesource.com/chromium/src/+/refs/heads/main/net/socket/client_socket_pool_manager.cc
- **HTTP/2:** one multiplexed session per origin, with `kInitialMaxConcurrentStreams = 100` unless the server's SETTINGS frame says otherwise. Excess streams queue. Source: https://chromium.googlesource.com/chromium/src/+/refs/heads/main/net/spdy/spdy_session.h

## What this changed in the design

1. **Fastly stalls instead of failing past 200 dynamic backends in use, and pooling needs stable names.** So backends get stable names per host, and wildcard origins are bounded before deploy.
2. **Fastly JS can't cancel a fetch, and its only per-request cutoffs are set per backend.** So a deadline abandons the fetch, and each backend gets a `firstByteTimeout` ceiling rather than a name per auction.
3. **Fastly timeouts probably reject rather than return a 503.** Handle both until tested.
4. **Cloudflare slots free at headers since 2026-04-09, but a slow bidder still holds one until `tmax`.** So callers plan what they hand off, and queue order matters.
5. **Neither Platform documents whether `waitUntil` work counts.** So ADR 0011 takes the strictest reading.
6. **No Host caps concurrent bidder requests per auction, and all three shuffle order.** PBS-Java's secondary bidders are kept on the map as a wanted feature.
7. **Prebid.js gives each request the full timeout, while both PBS versions compute remaining time minus buffers.** ADR 0011 follows PBS.
8. **Chrome's 6 per host applies only to HTTP/1.1, while Cloudflare's 6 is per invocation across all hosts.**
