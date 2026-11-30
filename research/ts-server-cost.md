# What does an auction-shaped workload cost in TypeScript on server runtimes?

Research for [#5](https://github.com/JoelPM/prebid-unified/issues/5) (map [#1](https://github.com/JoelPM/prebid-unified/issues/1)). Vocabulary follows [`GLOSSARY.md`](../GLOSSARY.md). The PBS baselines are reused, not re-measured, from prebid-core's [PBS CPU baseline](https://github.com/JoelPM/prebid-core/blob/research/pbs-cpu-baseline/research/pbs-cpu-baseline.md) (prebid-core #11). This branch is throwaway and never merged.

## TL;DR

- **Plain TypeScript on a mainstream runtime clears the bar by a wide margin.** On the same load harness, payloads, stub bidder and machine class as prebid-core's PBS baseline, a TS auction-shaped server used **~0.55–0.65 ms of CPU per 5-bidder auction** and **~0.74–1.0 ms per 10-bidder auction** at 1,000 auctions/s. That is roughly **0.35–0.6× PBS-Go** (1.17 / 2.07 ms) and **0.5–0.9× PBS-Java** (0.75 / 1.51 ms). The bar is "well under 10× PBS-Go".
- **p99 latency matches the Hosts** while the server has headroom: 21–25 ms at 5–10 bidders, the same as PBS-Go (21.5–24.8 ms). The stub's fixed 20 ms think time dominates both.
- **The measured server is leaner than PBS**, so these ratios flatter TS. It has no account config, privacy enforcement, floors, currency, cache or analytics, and its Adapters are sketches. The margin still absorbs that. TS would need to cost **~20× what was measured** before it reached 10× PBS-Go. prebid-core already found real Adapter logic in JS on V8 cheaper than PBS-Go's Hand-written Adapter (~45 µs against 64–71 µs, OpenX, same payload).
- **Single-threadedness is the real operational constraint, not speed.** One JS process tops out near one core. At 10 bidders and 2,000 auctions/s, every runtime's single process saturated and collapsed: Node degraded to a 330 ms p99, while Bun and Deno fell to 1–5 s p99 with most requests failing. Spreading the load over four Node workers (`node:cluster`) handled the same load at **1.06 ms CPU per auction, 22.7 ms p99**. PBS-Java at that load showed a 146 ms p99. So the Server Environment must run one process per core, and Core needs admission control or load shedding.
- **Runtime choice:** Node, Bun and Deno are within ~±20 % of each other on CPU. **Node** has the most mature multi-process story and the gentlest overload behavior. Bun's `node:cluster` load-balances only on Linux. Bun had the lowest compute-only cost and memory.
- **Compiling TS to native or WASM is not worth it for the Server Environment.** Hermes's typed native compilation is "not ready for use" and has no server I/O stack. Porffor is alpha. AssemblyScript is a different language (no closures, unions, async or settled JSON). prebid-core's Restricted TS → Rust works for Adapters, but only with a pinned subset, a custom runtime and a fuzz harness. That is exactly the complexity the map says not to add for performance, and the measurements show it isn't needed. It may still matter for Edge Environments without a JS engine; that is a separate question.

## Method

prebid-core's harness was reused unchanged except for the server under test.

- **Machine:** Apple M5 Max, 18 cores, macOS (arm64). This is the same machine class as prebid-core's PBS baseline. As there, absolute numbers aren't portable to x86-64 Linux, but ratios on one machine are meaningful.
- **Runtimes:**
  - Node v26.12.0 (V8), which runs `.ts` directly via type stripping, with no flags.
  - Bun 1.4.5 (JavaScriptCore).
  - Deno 2.9.6 (V8 15.0).
  - One unmodified source file runs on all three, using only `node:http`, `node:zlib` and `structuredClone`.
- **Load and stub:** prebid-core's [`loadgen`](https://github.com/JoelPM/prebid-core/blob/research/pbs-cpu-baseline/research/pbs-cpu-baseline/loadgen/main.go) and [`stub`](https://github.com/JoelPM/prebid-core/blob/research/pbs-cpu-baseline/research/pbs-cpu-baseline/stub/main.go).
  - The load is open-loop at a fixed rate, with 20 s of warm-up and 30 s measured.
  - The stub is a separate process with 20 ms of think time, returning 3 bids per bidder with ~1.4 KB of `adm` each.
- **Requests:** prebid-core's `auction-{1,3,5,10}.json`: 3 banner imps, site, device, 5 EIDs, schain, `us_privacy`, and targeting with bidder keys. The bidders are the same real ones, in the same order.
- **CPU:** user+sys of the server process from `ps`, divided by completed requests, the same metric as the PBS numbers.
  - For cluster runs, [`loadgen-tree`](ts-server-cost/loadgen-tree/main.go) sums the primary and its workers.
- **Server under test:** [`ts/auction.ts`](ts-server-cost/ts/auction.ts) does, per auction:
  - Parse and validate the ORTB request.
  - For each bidder, deep-clone the request, set `imp.ext.bidder` to that bidder's params and strip the other bidders' params.
  - Run the bidder's Adapter `makeRequests`. These are shape-faithful sketches of PBS-Go's Adapters (OpenX `tagid`/`bc`/`delDomain`, PubMatic `adSlot` parsing, etc.).
  - JSON-encode the outgoing request, and gzip it where PBS-Go's `static/bidder-info` sets `endpointCompression` (openx, pubmatic, triplelift, sovrn, medianet, smartadserver).
  - POST to the stub over a keep-alive agent and parse the response.
  - Run `makeBids` and validate each bid.
  - Apply "medium" price granularity, build winner and bidder targeting keys, and pick the winner per imp.
  - Encode a PBS-shaped response with `ext.responsetimemillis` and `ext.errors`.
- **Compute-only:** [`ts/compute.ts`](ts-server-cost/ts/compute.ts) is generated from `auction.ts` by [`mkcompute.py`](ts-server-cost/mkcompute.py). It runs the same pipeline in a loop with the stub's response bytes canned, so it measures JS work alone. Outgoing JSON and gzip are still done; sockets are not.
- **Reproducing:** the run scripts ([`run-ts.sh`](ts-server-cost/run-ts.sh), [`sweep-all.sh`](ts-server-cost/sweep-all.sh), [`run-cluster.sh`](ts-server-cost/run-cluster.sh)) expect to sit next to prebid-core's `research/pbs-cpu-baseline/` tree, with `bin/stub`, `bin/loadgen` and `requests/`. Bun and Deno were installed from their npm packages into a scratch directory. Raw output is in [`results/`](ts-server-cost/results/).

## Results

### CPU per auction (µs), 1,000 auctions/s, single process

The PBS rows are prebid-core's medians, not re-measured.

| | 1 bidder | 3 | 5 | 10 | p50 / p99 at 10 bidders | RSS at 10 bidders |
|---|---:|---:|---:|---:|---|---:|
| PBS-Go (`GOMAXPROCS=4`) | 658–864 | 1,016 | **1,159–1,183** | **2,066–2,090** | 21.2 / 22.4–24.8 ms | not measured |
| PBS-Java (4 cpu, 2 GB heap) | 474–484 | 635 | **745–749** | **1,497–1,524** | 21.4 / 23.5–23.8 ms | not measured |
| TS on Node 26 | 327 | 495 | **548 / 602** | **778 / 788** | 20.9 / 21.8 ms | 192–204 MB |
| TS on Bun 1.4 | 268 | 546 | **601 / 606** | **739 / 740** | 20.7 / 22.1 ms | 129 MB |
| TS on Deno 2.9 | 386 | 539 | **628 / 673** | **850 / 1,017** | 20.9–21.1 / 23.3–25.5 ms | 165–184 MB |

Two figures in a cell are two separate runs. Raw output: [`results/ts-sweep.txt`](ts-server-cost/results/ts-sweep.txt).

**Ratio to PBS-Go, 5 / 10 bidders:**

| Runtime | 5 bidders | 10 bidders |
|---|---:|---:|
| Node | 0.47–0.52× | 0.38× |
| Bun | 0.51× | 0.36× |
| Deno | 0.54–0.58× | 0.41–0.49× |

TS scales more gently per bidder than PBS: ~25–55 µs per extra bidder between 5 and 10, against PBS-Go's ~180 µs. The event loop batches socket work across concurrent bidder calls, and the sketch Adapters are cheap.

### Compute-only (JS work, no sockets), µs per auction, single thread

| | 1 bidder | 5 | 10 |
|---|---:|---:|---:|
| Node | 32 | 187 | 427 |
| Bun | 24 | 148 | 356 |
| Deno | 34 | 204 | 549 |

Raw output: [`results/ts-compute.txt`](ts-server-cost/results/ts-compute.txt).

- **Where the CPU goes:** JS work is roughly a third to a bit over half of the loaded CPU; the rest is HTTP server and client work in the runtime.
- **Comparison with PBS-Go:** PBS-Go's pprof attributes most of its CPU to syscalls, the scheduler and JSON, not Adapters.
- **Gzip is part of this figure:** in the compute-only numbers, outgoing gzip for 3 of 5 bidders is a noticeable share.

### Multi-core and saturation

At 2,000 auctions/s, 10 bidders means 20,000 outbound bidder calls/s plus 2,000 inbound. That is more than one JS thread can do. Raw output: [`results/ts-sweep.txt`](ts-server-cost/results/ts-sweep.txt) and [`results/ts-cluster.txt`](ts-server-cost/results/ts-cluster.txt).

| 2,000 auctions/s | 5 bidders: CPU µs, p99 | 10 bidders: CPU µs, achieved rps, p99 |
|---|---|---|
| PBS-Java (prebid-core) | 865, 25 ms | 1,669, ~1,985 rps, **146 ms** |
| Node, 1 process | 382, 21.1 ms | saturated: 1,239 rps, 22k failures, p99 330 ms, RSS 568 MB |
| Bun, 1 process | 337, 21.7 ms | collapsed: 298 rps, p99 3.6 s, RSS 5.7 GB |
| Deno, 1 process | 487, 23.2 ms | collapsed: 118 rps, p99 4.9 s |
| **Node, `node:cluster` ×4** | 539, 21.3 ms | **1,062, 1,995 rps, 22.7 ms**, RSS 747 MB total |
| Bun, `node:cluster` ×4 (macOS) | 336, 21.7 ms | collapsed (no load balancing on macOS, see below) |

PBS-Go's nearest point is 1,500 auctions/s at 10 bidders: 2,012 µs, 30.3 ms p99.

What this shows:

- **Per-process limit.** A JS server process is bounded by one core of JS work. With four Node workers, the TS server carried PBS's highest load point at about half PBS-Go's CPU per auction and a p99 better than PBS-Java's.
- **Clustering cost.** Four workers cost more CPU per auction than one process at low load (999 against 778 µs at 10 bidders, 1,000 rps): less batching per event loop. That is still 0.5× PBS-Go.
- **Overload behavior differs by runtime.** Past saturation, Node sheds with errors at a few hundred ms. Bun and Deno queued until latency reached seconds, and Bun's RSS grew to 5.7 GB. Core needs admission control (bounded in-flight auctions, early 503) whatever the runtime.
- **Bun clustering is Linux-only.** Bun documents that `node:cluster` HTTP servers "each bind their own socket", so "load-balancing HTTP requests across processes is only supported on Linux (through `SO_REUSEPORT`)" ([Bun Node.js compatibility](https://bun.com/docs/runtime/nodejs-compat)). Its 4-worker macOS numbers match one process, which is consistent with that. Not tested on Linux.

### Memory

- **Per process:** a TS process sat at 113–204 MB RSS at 1,000 auctions/s (Bun lowest). Four Node workers totalled ~0.7 GB.
- **PBS for comparison:** prebid-core did not record PBS RSS. PBS-Java ran with a fixed 2 GB heap (`-Xms2g -Xmx2g`), so no like-for-like memory comparison is claimed here.

## How lean is the TS server, and does it matter?

Things PBS does per auction that `auction.ts` doesn't:
- stored requests and account config
- the privacy/activity-control pipeline (GDPR, GPP, USP)
- floors, currency conversion, bid adjustments
- the hooks/modules pipeline
- deeper request validation and per-bidder FPD
- Prebid Cache
- analytics
- real Adapter logic in full

prebid-core's baseline also had most of these switched off (no stored requests, cache, analytics, modules or currency fetch), so the gap is narrower than the list suggests. Two bounds:

- **Adapters.** PBS-Go's real Hand-written Adapters cost ~21–46 µs per call on this payload (prebid-core #11). Charging TS that much extra per bidder, on top of the sketches, adds ~150 µs at 5 bidders and ~300 µs at 10. TS stays at ~0.5–0.7× PBS-Go. prebid-core #3 measured a JS port of OpenX on V8 at ~45 µs, against 64–71 µs for PBS-Go's Hand-written Adapter on a heavier payload. Real Adapter logic in JS is not slower than Go's.
- **Everything else.** To reach 10× PBS-Go, the unmeasured Core work would need to cost ~20× the whole measured auction. Nothing in PBS's profile suggests that: prebid-core's pprof puts PBS-Go's CPU mostly in syscalls, scheduler and JSON.

The bar "well under 10× PBS-Go" is therefore met with an order of magnitude to spare. Even "within ~1–2× PBS-Go" looks likely.

## TS → native / WASM options

| Option | What it is (primary source) | Fit for the Server Environment |
|---|---|---|
| **Hermes typed / `shermes` (formerly "Static Hermes")** | Hermes "can also compile JavaScript ahead of time to native code, using the `shermes` tool". Typed compilation "is under active development and not ready for use". TypeScript is "currently converted to Flow by an AST pass"; TS's structural typing means "a compiler can therefore not derive an object layout from a class" ([Hermes README](https://github.com/facebook/hermes/blob/main/README.md)). Hermes is a React Native engine and has no HTTP or socket stack. | No. Not ready, and it would mean writing a server runtime around an engine. The typed speedup needs Flow-like soundness that ordinary TS doesn't give. |
| **Porffor** | "An ahead-of-time JavaScript compiler" to C, with WebAssembly support. "Porffor is alpha and still has a lot to do" ([porffor.dev](https://porffor.dev/), [repo](https://github.com/CanadaHonk/porffor)). | No. Alpha, with no server I/O story. |
| **AssemblyScript** | "a **variant** of TypeScript" that compiles "strictly typed code ahead of time" to WebAssembly ([intro](https://www.assemblyscript.org/introduction.html)). Status: "Closures … are not yet supported", "Union types are not supported yet … There is no `any` type", "Throwing currently aborts the program", "There is no concept of async/await yet", "JSON … we haven't settled on a standard yet" ([status](https://www.assemblyscript.org/status.html)). | No. It is a different language. An OpenRTB pipeline built on open JSON, unions and async can't be written in it as ordinary TS. |
| **Restricted TS → Rust** (prebid-core Form E′) | An Adapter subset of TS, transpiled to Rust/WASM. It reached parity on 33/33 fixtures, with 0 fuzz differences over 77k calls. It needed 12 pinned semantics, 35 rejection rules and a JS-exact Rust runtime, and still had residual differences (ints > 2^53, key order). It added +13–32 µs per call under wazero ([prototype](https://github.com/JoelPM/prebid-core/blob/prototype/ts-transpiler/prototype/ts-transpiler/README.md)). | Only where there's no JS engine. It was built to embed in PBS-Go/PBS-Java, which Prebid Unified replaces. For the Server Environment it adds a language subset, a second runtime and a conformance burden, to buy speed the measurements show isn't needed. |

**Conclusion:** the Server Environment should run plain TS on a mainstream JS runtime. Compile-to-native or compile-to-WASM paths are complexity spent chasing parity that isn't needed, which the map's Notes rule out. Whether an Edge platform needs a non-JS build is out of scope here.

## Caveats

- **Hardware:** one machine, macOS arm64, not production x86-64 Linux. The PBS numbers come from prebid-core on the same machine class, run earlier.
  - Same-harness ratios should hold roughly.
  - Kernel and socket costs differ on Linux, and they are a large share of both TS's and PBS's CPU.
- **The server is a sketch** (see "How lean"). This is a cost envelope, not a parity claim.
- **Bidder fan-out isn't fully real:** the stub answers in a fixed 20 ms with 3 bids per bidder. There are no timeouts, partial failures or no-bids, and connections are local keep-alive. Real auctions pay TLS and more connection churn, which hits every Host.
- **Runtime HTTP stacks:** `node:http` was used for portability. Bun's `Bun.serve`/`fetch` and Deno's `Deno.serve` native APIs weren't tried, and may be cheaper on those runtimes.
- **Run-to-run spread:** Deno varied most between runs (850 against 1,017 µs at 10 bidders). Node and Bun repeated within ~10 % and ~1 %.

## Sharp questions / fog surfaced

1. **Process model for the Server Environment:** one process per core (`node:cluster`, or a supervisor/orchestrator), or worker threads? This feeds the "Server infrastructure" open item on the map.
2. **Admission control belongs in Core:** bounded in-flight auctions and early rejection. All three runtimes degraded badly past one core per process.
3. **Reference runtime:** Node (most mature clustering and overload behavior), or keep Core runtime-agnostic through `node:*` APIs? This bench ran one file unchanged on all three. Keeping to a portable API surface looks cheap and keeps Bun/Deno open.
4. **Rerun on x86-64 Linux** with TLS to the bidders and a production-like auction (stored request, cache, privacy). That would firm up the ratio; it isn't needed to answer the 10× question.
