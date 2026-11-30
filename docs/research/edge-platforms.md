# What do Cloudflare Workers and Fastly Compute allow?

Research for [#4](https://github.com/JoelPM/prebid-unified/issues/4), under the map [#1](https://github.com/JoelPM/prebid-unified/issues/1). Researched 2026-11-30. Platform limits change often, so each one carries the date of the page it came from.

## Answer

For a complete 5–10 bidder auction run by Prebid Unified in the Edge **Environment**, these are the limits that matter:

1. **Cloudflare: 6 simultaneous open connections per invocation.** A connection counts until its response headers arrive, and a seventh fetch waits in a queue. With 10 bidders, 4 of them can't start until an earlier one answers. Every other subrequest made during the auction (ID, RTD, consent, cache, analytics) takes from the same 6 slots, and so do service bindings. The total number of subrequests isn't a constraint on the paid plan (10,000; the Free plan allows 50).
2. **Fastly: 32 backend requests per execution (10 on trial accounts).** 10 bidders fit, but bidder calls, ID/RTD lookups, cache writes and analytics beacons all share that budget, so Core has to count them. Bidder endpoints are only known at runtime, so they also need dynamic backends (at most 200 per service).
3. **Fastly: 50 ms CPU per request, if Core runs as JavaScript.** PBS-Go spends about 1.2 ms of CPU on a 5-bidder auction ([prebid-core#11](https://github.com/JoelPM/prebid-core/issues/11)). Rust compiled to Wasm stays far below 50 ms. JS on Fastly runs inside SpiderMonkey compiled to Wasm (StarlingMonkey), with AOT compilation on by default since SDK 4.0. Its CPU cost for an auction hasn't been measured, and it's the one open feasibility risk. Cloudflare runs JS in V8 with a JIT; the paid plan allows 30 s of CPU by default (the Free plan's 10 ms would be tight).
4. **Constraints that don't bind:** wall-clock time (Cloudflare has no limit while the client is connected; Fastly allows 2 min), memory (128 MB on both), bundle size (64 MiB on Cloudflare, 100 MB on Fastly), headers (128 KB on both) and cost (neither platform bills time spent waiting on bidders).

**How Trusted Server copes:** it avoids fanning out to bidders at the Edge. It sends one request to a remote PBS, which does the bidder fan-out, plus a few other providers such as APS. It's written in Rust and compiled to `wasm32-wasip1`, uses dynamic backends with a budget of 160 auction names, and enforces an absolute deadline with a 10 MiB response budget. On Fastly it can opt into sandbox reuse. On Cloudflare it currently allows only one auction provider. So Trusted Server is no evidence that a full bidder fan-out works at the Edge. Prebid Unified, which runs a complete auction in every Environment, would be the first to do it.

## Platform comparison

| | Cloudflare Workers (Paid / Standard) | Fastly Compute (default) |
|---|---|---|
| Execution model | V8 isolates. One isolate may serve many requests at once on a single-threaded event loop, and globals persist across requests [CF-how] | One Wasm sandbox per request by default. Sandbox reuse is opt-in, one request at a time [F-sandbox] |
| Languages | JS and TS (V8), Python, Rust (Wasm), other languages via Wasm [CF-lang] | Official SDKs: Rust, JavaScript, Go, C++. Any Wasm binary also works [F-start] |
| How JS/TS runs | Native V8 with a JIT | `js-compute-runtime` builds a Wasm module containing StarlingMonkey (SpiderMonkey). AOT (weval) has been on by default since 4.0.0 (2026-10-06); the docs cite it as about 3× faster [F-js][F-jscr] |
| CPU per request | 30 s by default, configurable to 5 min. Free plan: 10 ms. Waiting on `fetch` doesn't count [CF-lim] | **50 ms** [F-lim] |
| Wall clock | No limit while the client is connected. `waitUntil` allows +30 s after the response [CF-lim] | **2 min** (60 s on trial accounts) [F-lim] |
| Memory | 128 MB per isolate, covering JS heap and Wasm [CF-lim]. The isolate is shared by concurrent requests [CF-how] | 128 MB heap, 1 MB stack per execution [F-lim] |
| Bundle size | 64 MiB uncompressed, no compressed limit. Global-scope startup ≤ 1 s [CF-lim] | 100 MB compiled package [F-lim] |
| Outbound fetch count | 10,000 subrequests per invocation, configurable up to 10M. Free plan: 50. Each redirect hop counts [CF-lim] | **32 backend requests** per execution (10 on trial) [F-lim] |
| Outbound concurrency | **6 connections open at once** (only those still waiting for headers count). Further fetches queue. Service bindings share the limit [CF-lim] | No separate concurrency cap is documented. `send_async` + `select` (Rust; `select` accepts up to 16,384 pending requests) or concurrent `fetch` promises (JS); the 32-request total binds first [F-select][F-maxpend] |
| Backends | Any URL | Each fetch names a static or dynamic backend. **200 dynamic backends per service**, registered per node [F-lim][F-backends] |
| Headers / URL | 128 KB request and 128 KB response headers, 16 KB URL [CF-lim] | 128 KB each, 8 KB URL [F-lim] |
| Cookies | `Headers.getAll('Set-Cookie')` returns each value separately; `append` keeps multiple `Set-Cookie` headers [CF-headers] | JS: `Headers.prototype.getSetCookie` [F-jscr-docs] |
| Post-response work | `ctx.waitUntil` (≤ 30 s) [CF-lim] | `FetchEvent.waitUntil` (JS) [F-jscr-docs] |
| KV | Workers KV: 1 write/s per key, 1,000 operations per invocation, 512 B keys, 25 MiB values, 30 s minimum `cacheTtl` [CF-kv] | KV Store: 5 stores, 25 MB values, 1 write/s per item, about 1,000 writes and 5,000 reads per second per store (soft limits) [F-lim] |
| Config / secrets | Up to 128 vars and secrets, 5 KB each [CF-lim] | Config Store: 5 stores × 500 entries × 8,000 chars. Secret Store: 10 secrets, **5 reads per request** [F-lim] |
| Cost | $5/month minimum. 10M requests and 30M CPU-ms included. Then **$0.30 per 1M requests + $0.02 per 1M CPU-ms**. No charge for duration, subrequests or egress [CF-price] | 10M requests and 100M vCPU-ms free per month. Then **$0.50 per 1M requests + $0.05 per 1M vCPU-ms**, volume-tiered [F-price]. The GB-s duration metric applies only to service orders from before 2026-03-17 [F-compute] |

Source dates: CF-lim 2026-11-25, CF-price 2026-11-18, CF-kv 2026-10-30, CF-headers 2026-11-18, CF-how 2026-09-18, F-lim 2026-06-16, F-compute 2026-03-31, js-compute-runtime 4.4.1 (2026-11-26), fastly crate 0.13.3.

## Which limits bind a 5–10 bidder auction

Assume one auction request, N = 5–10 bidder calls, plus a handful of other subrequests: an ID module or two, an RTD lookup, a cache write and an analytics beacon (fire-and-forget through `waitUntil`).

**Outbound requests.**
- *Cloudflare:* the total count is no issue on the paid plan. The cap of 6 simultaneous connections is the real constraint. A connection holds its slot until headers arrive, so a slow bidder holds one for up to `tmax`. With 10 bidders under a 1 s `tmax`, the bidders still queued start late and may not answer in time. Core has to make the Environment's concurrency visible: start bidder calls first, send RTD/ID lookups before the auction or let them share the budget, and send analytics after the response through `waitUntil`. Splitting the fan-out across a second Worker doesn't help through a service binding, because service-bound Workers share the limit [CF-lim]. Whether calling a second Worker over its public URL gets a fresh budget is untested.
- *Fastly:* 10 bidders + ID/RTD + cache + analytics ≈ 15–20 requests, under 32 but not by much. On a trial account the cap is 10, which can't run a 10-bidder auction. Bidder hosts come from Vendor Modules, so they'll be dynamic backends. Each distinct host and settings combination uses one of the 200 per-service slots, and Trusted Server keeps 40 of those for non-auction traffic [TS-orch].

**CPU.**
- *Cloudflare:* no constraint on the paid plan. On the Free plan's 10 ms, the auction CPU must stay under 10 ms. That's plausible for JIT-compiled JS at about 1–3 ms for 5 bidders, by analogy with PBS-Go's 1.2 ms [prebid-core#11], but it hasn't been measured.
- *Fastly:* 50 ms per request. Rust compiled to Wasm costs about 1.5× native, measured on wazero [prebid-core#3], or a few ms per auction, which is comfortable. JS/TS in StarlingMonkey is the open question. prebid-core measured a different engine in Wasm (QuickJS/Javy: ~0.5 ms instantiation plus a 5–20× slowdown [prebid-core#3]), and StarlingMonkey with weval AOT isn't the same thing. With a fresh sandbox per request, global-scope setup such as parsing Operator config or Vendor Module tables also runs on every request unless it's done at build time (Wizer-style pre-initialization) or sandbox reuse is turned on. Reusable sandboxes don't change billing and keep the per-request CPU and wall-clock limits [F-sandbox].

**Wall clock.** Auctions last up to `tmax`, typically 1–2 s, far below Fastly's 2 min (60 s on trial). Neither platform counts waiting on I/O as CPU. Fastly can't cancel a pending request. Trusted Server abandons pending requests at the deadline instead [TS-arch].

**Memory.** Bid responses are KB-sized, so 128 MB is plenty. On Cloudflare the 128 MB belongs to an isolate that serves concurrent requests [CF-how], so Core should cap the response bytes it holds. Trusted Server caps them at 10 MiB per auction [TS-orch].

**Bundle.** Neither cap (64 MiB / 100 MB) is close to binding for Core plus an Operator's chosen Vendor Modules. On Fastly JS, the engine ships inside the package.

**Storage.** Neither KV is a transactional store: Cloudflare KV is cached with a 30 s minimum TTL and allows 1 write/s per key, and Fastly KV allows 1 write/s per item. They suit stored requests, Operator config and ID-graph lookups, but not per-auction counters. Fastly's Config Store (500 entries × 8 KB) is too small for a large stored-request set, so that goes in KV. Fastly allows only 5 Secret Store reads per request.

**Cost per 1M auctions (illustrative, list prices, past the free tier):** at 5 ms CPU, Cloudflare ≈ $0.30 + $0.10 = **$0.40** and Fastly ≈ $0.50 + $0.25 = **$0.75**. At 25 ms CPU (the slow-JS case), Fastly ≈ **$1.75**. Bidder fan-out costs nothing on either platform, because neither bills subrequests or wait time (except legacy Fastly service orders with a duration metric).

## How Trusted Server copes

From [IABTechLab/trusted-server](https://github.com/IABTechLab/trusted-server) @ `db36dc0` (2026-11-24):

- **No per-bidder fan-out at the Edge.** Its auction "providers" are a remote PBS (default `timeout_ms` 1000), APS (800 ms) and "standard" OpenRTB endpoints. PBS does the bidder fan-out [TS-orch]. A typical auction therefore makes 1–3 backend requests.
- **Rust compiled to Wasm.** The Fastly platform adapter targets `wasm32-wasip1`, the Cloudflare one `wasm32-unknown-unknown`, and Spin a `wasm32-wasip1` component [TS-arch].
- **Dynamic backends with a budget.** Backend names are a hash of the target and its settings. Startup rejects auction plans that could need more than 160 of the 200 dynamic backends [TS-orch], [`backend_naming.rs`](https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/crates/trusted-server-core/src/platform/backend_naming.rs).
- **Absolute deadline.** Requests start at dispatch. Collection waits only until the deadline, then takes a nonblocking snapshot of responses that have completed. Unfinished requests are abandoned, because the Fastly SDK has no cancel. Retained payloads share a 10 MiB budget [TS-orch].
- **Optional sandbox reuse** on Fastly (`fastly::http::serve::Serve`, SDK 0.12.1+) to avoid rebuilding app state per request. It reports vCPU-ms and heap per sandbox [`sandbox.rs`](https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/crates/trusted-server-adapter-fastly/src/sandbox.rs).
- **Cloudflare is single-provider.** The Cloudflare platform adapter starts fetches concurrently but implements `select` for only one response, so it rejects auctions with more than one provider. Its status is "development" [TS-cf], [`platform.rs`](https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/crates/trusted-server-adapter-cloudflare/src/platform.rs). This is a gap in Trusted Server, not a platform limit, but it means nobody has shown multi-provider fan-out on Workers yet.

## Implications for the spec

- **Edge Core needs a request budget:** a per-Environment budget for outbound requests and concurrency (Cloudflare: 6 at once; Fastly: 32 in total). Core orders bidder calls before other subrequests and moves analytics after the response through `waitUntil`.
- **Bidder endpoints are runtime data,** which on Fastly means dynamic backends. The Operator build or config should list them so backend usage is known before deploy, as Trusted Server's startup check does.
- **The authored-language choice hinges on Fastly CPU.** TypeScript runs natively on Cloudflare. On Fastly it runs as JS inside Wasm, under a 50 ms CPU limit. Rust (or another language compiled to Wasm) is safe on both platforms. A prototype ticket should measure a 10-bidder auction in StarlingMonkey with AOT on Fastly. Viceroy runs locally but doesn't enforce production CPU limits, so the prototype needs a real deploy.
- **Per-request startup matters on Fastly:** config and Vendor Module registries should be built at build time or kept in a reused sandbox, not rebuilt for every request.

## Sources

- [CF-lim] Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/ (modified 2026-11-25)
- [CF-price] Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/ (2026-11-18)
- [CF-kv] Workers KV limits: https://developers.cloudflare.com/kv/platform/limits/ (2026-10-30)
- [CF-headers] Workers Headers: https://developers.cloudflare.com/workers/runtime-apis/headers/ (2026-11-18)
- [CF-how] How Workers works: https://developers.cloudflare.com/workers/reference/how-workers-works/ (2026-09-18)
- [CF-lang] Workers languages: https://developers.cloudflare.com/workers/languages/
- [F-lim] Fastly Compute resource limits: https://docs.fastly.com/products/compute-resource-limits (2026-06-16)
- [F-compute] Fastly Compute product/billing: https://docs.fastly.com/products/compute (2026-03-31)
- [F-price] Fastly pricing: https://www.fastly.com/pricing/ (fetched 2026-11-30)
- [F-start] Getting started with Compute: https://www.fastly.com/documentation/guides/compute/getting-started-with-compute/
- [F-js] JavaScript on Compute: https://www.fastly.com/documentation/guides/compute/developer-guides/javascript/
- [F-sandbox] Sandbox execution lifecycle: https://www.fastly.com/documentation/guides/compute/developer-guides/sandbox-lifecycle/
- [F-backends] Backends: https://www.fastly.com/documentation/guides/integrations/backends/
- [F-select] `fastly::http::request::select` (fastly 0.13.3): https://docs.rs/fastly/latest/fastly/http/request/fn.select.html
- [F-maxpend] `MAX_PENDING_REQS` = 16,384: https://docs.rs/fastly-shared/latest/fastly_shared/constant.MAX_PENDING_REQS.html
- [F-jscr] fastly/js-compute-runtime (StarlingMonkey submodule, weval AOT, CHANGELOG 4.4.1 2026-11-26): https://github.com/fastly/js-compute-runtime, https://github.com/fastly/js-compute-runtime/blob/main/CHANGELOG.md
- [F-jscr-docs] js-compute-runtime docs: `Headers.prototype.getSetCookie`, `FetchEvent.prototype.waitUntil`: https://github.com/fastly/js-compute-runtime/tree/main/documentation/docs/globals
- StarlingMonkey: https://github.com/bytecodealliance/StarlingMonkey
- [TS-orch] Trusted Server auction orchestration: https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/docs/guide/auction-orchestration.md
- [TS-arch] Trusted Server architecture: https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/docs/guide/architecture.md
- [TS-cf] Trusted Server Cloudflare guide: https://github.com/IABTechLab/trusted-server/blob/db36dc0ecad8c3041bc443fb6487aeae162e3ed3/docs/guide/cloudflare.md
- [prebid-core#3] Can each server Host embed a WASM module acceptably?: https://github.com/JoelPM/prebid-core/issues/3
- [prebid-core#11] What is PBS's per-auction CPU baseline?: https://github.com/JoelPM/prebid-core/issues/11
