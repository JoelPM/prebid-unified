# TypeScript, compiled to JavaScript in every Environment

Prebid Unified is written in strict TypeScript by everyone (Core, Platform Bindings and Vendor Modules) and compiled to JavaScript for the Browser, Server and Edge, never to native code or WASM. JavaScript is the only language every Environment runs natively, and the measurements left no case for anything else: TS on Node costs ~0.35–0.6× PBS-Go's CPU per auction ([#5](https://github.com/JoelPM/prebid-unified/issues/5)), a 10-bidder TS auction fits Fastly Compute's 50 ms CPU limit at 25 ms p99 ([#9](https://github.com/JoelPM/prebid-unified/issues/9)), and Rust→WASM in the browser costs ~2.7× a JS Adapter's bytes plus a runtime floor ([prebid-core#10](https://github.com/JoelPM/prebid-core/issues/10)).

## Considered Options

- **Rust (or Go) compiled to WASM for the Browser and Edge.** Fails the Browser bundle budget: WASM bytecode is structurally less dense than minified JS for property-access code like Adapters.
- **Restricted TypeScript transpiled to Rust for the Server and Edge** (prebid-core's approach). Works, but needs a pinned language subset, a custom runtime and fuzzing to chase performance this effort doesn't need.
- **TS compiled to native or WASM for the Server** (Hermes, Porffor, AssemblyScript). Not production-ready, or a different language.

## Consequences

- **Portability is enforced by the compiler.** Core and Vendor Modules compile against the ECMAScript library and Core's Capability interfaces only: no DOM, no `@types/node`, no Platform globals. Only Platform Bindings see Platform APIs. npm dependencies must obey the same rule.
- **One ESM bundle per Environment, built at build time.** It holds every Core feature and Vendor Module the Deployment assigns to that Environment. No module code is loaded at runtime; Browser Script Loading is only for a Vendor's own external scripts. ESM only, no CommonJS.
- **Environment-specific code lives in separate files**, chosen by the build, never behind runtime checks, so Server-only code can't ship dead in the Browser bundle.
- **Browser:** one modern baseline (roughly Prebid.js's current browserslist); no ES5 build, recorded as a Known Difference. Budget: Core with Prebid.js core's features ≤ 67.1 KB gz, each Adapter ≤ its Prebid.js equivalent, checked in CI. Revisit the budget if it turns out to be a showstopper.
- **Server:** Node is the reference Platform with a required, tested Platform Binding; Bun and Deno are documented but optional. Performance target is ≤ 1× PBS-Go CPU per auction at matching features on the same load; above 2× is a regression that needs a written explanation. The parity harness measures it. One JS process uses one core, so the Server needs a process model.
- **Edge:** Cloudflare Workers runs an ESM Worker bundle on V8; Fastly Compute runs the same code under `@fastly/js-compute` (StarlingMonkey). Each Deployment's Edge CPU budget is measured on Fastly, with a 40 ms p99 ceiling.
