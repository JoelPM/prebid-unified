# PROTOTYPE results: Can a TypeScript auction fit Fastly Compute's CPU budget?

Throwaway prototype for [JoelPM/prebid-unified#9](https://github.com/JoelPM/prebid-unified/issues/9). Never merged.

## Answer

**Yes, with room to spare.** A complete 10-bidder auction in TypeScript, run as JS on StarlingMonkey on a real Fastly Compute deploy, used **~9–15 ms of vCPU on average, 25 ms at p99 and 27 ms at worst**, against the 50 ms per-request limit. That's for the full networked auction with 12 bidder calls; with canned bidder responses (no network) it was ~9 ms mean and 18 ms p99.

## What ran

- `src/index.ts`: a port of [`research/ts-server-cost`'s `auction.ts`](https://github.com/JoelPM/prebid-unified/blob/research/ts-server-cost/research/ts-server-cost/ts/auction.ts) with the logic unchanged. Per auction it:
  - parses and validates the ORTB request (prebid-core's `auction-10.json`: 3 banner imps, 10 real bidders, 5 EIDs, schain)
  - for each bidder, deep-clones the request and runs a shape-faithful Adapter sketch
  - JSON-encodes and gzips the outgoing requests where PBS-Go does
  - fetches the bidders over dynamic backends; sharethrough splits per imp, so 12 backend requests in all
  - parses 3 bids per response (~1.4 KB `adm` each), validates and price-buckets them, builds targeting and picks winners
  - encodes the response
- Runtime: `@fastly/js-compute` 4.4.2 (StarlingMonkey, weval AOT on by default), bundled with esbuild.
- The "bidders" are a second Compute service (`stub-service/`) returning the canned stub response, at about 1 ms of vCPU per call. A service fetching itself got 503s, probably from loop detection; that never came up again once the bidders were another host.
- CPU is `vCpuTime()` from `fastly:compute` at the end of the handler, which only has 1 ms resolution, so these are means over 300 requests per mode. Requests were sent one at a time from a laptop in the US Midwest and served from Chicago (CHI). Each request got a fresh sandbox, the default.

## Numbers (vCPU ms per auction, 300 requests each)

| Build | Mode | mean | p50 | p90 | p99 | max |
|---|---|---:|---:|---:|---:|---:|
| AOT (default) | networked, 12 bidder fetches | 14.9 | 14 | 21 | 25 | 27 |
| AOT (default) | canned responses, no network | 9.4 | 9 | 13 | 18 | 18 |
| `--disable-aot` | networked | 12.1 | 11 | 15 | 22 | 27 |
| `--disable-aot` | canned | 13.4 | 13 | 16 | 21 | 46 |

In-sandbox bench (`/bench?iters=200`: 200 canned auctions in one request, 5 runs per build):

- First auction: 6–12 ms. Steady state after 10: **4.4–5.2 ms** per auction (AOT 4.4–5.0, no AOT 4.6–5.2).
- Each bench run used ~0.9–1.0 s of vCPU in one request and **was not killed**. In this account the 50 ms limit didn't act as a hard per-request kill. Don't design around that: the documented limit is 50 ms.

Raw runs: `results/res-aot-v7.json`, `results/res-noaot-v8.json`.

## What it means

- **TypeScript is viable on Fastly.** The worst networked auction used about half the budget. The headroom (~25 ms at p99) has to cover what the prototype leaves out: floors, currency, privacy enforcement, ID/RTD Modules, analytics and cache writes. prebid-core and the server-cost research suggest those are smaller than the Adapter, JSON and fan-out work measured here, but this isn't proven. A full Core in a Deployment should keep a CPU budget per Environment and measure it.
- **StarlingMonkey is roughly 6–20× slower than Node's V8 on this workload.** Node used ~0.8 ms per 10-bidder auction on an M5 Max, against ~4.7 ms warm and ~9–15 ms cold here. Some of that gap is hardware, so the ratio is rough.
- **Cold cost is what counts.** Each request gets a fresh sandbox, and the first auction in one costs about twice the steady-state cost. Sandbox reuse would bring it toward ~5 ms.
- **AOT (weval) made no measurable difference** for a short, cold, JSON-heavy request: the differences were within run-to-run noise. Don't count on AOT for headroom.
- **Top-level initialisation was free per request** (`x-vcpu-start` was always 0). js-compute snapshots module evaluation at build time, so Operator config and Vendor Module registries built at module top level cost nothing per request.
- **Each backend fetch costs CPU:** networked minus canned is ~5 ms for 12 fetches, so roughly 0.4 ms of vCPU per bidder call. The request scheduler should count this when it budgets fan-out.
- **Platform gaps found:** there's no `AbortSignal` (`AbortSignal.timeout` throws a `ReferenceError`), so Core's timeout must come from the Platform Binding (backend timeouts or racing a timer), not `AbortSignal`. New versions also took minutes to reach every node.

## Reproduce

```
npm ci
BUILD=aot JSCR_FLAGS= fastly compute publish            # auction service
(cd stub-service && fastly compute publish)              # stub bidder service
POST https://<auction-host>/openrtb2/auction?stubhost=<stub-host>   # networked
POST https://<auction-host>/openrtb2/auction?canned=1               # no network
GET  https://<auction-host>/bench?iters=200
```

The measurement script is `measure.py`.
