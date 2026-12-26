# Config is overridable at runtime unless locked

Only what changes a bundle's contents or the pre-deploy check is fixed at build: the module set, which Environments each module and Core feature is assigned to, Capabilities, fetch origins (including any `config` key that templates one) and which Migration Shims are on. Every other config value can be set at runtime through a **Config Override**, by page code in Browser or by an External Client's request. Overrides apply after Deployment config and account config, and a key can be overridden unless some layer has locked it. This supersedes the Page Config point of [ADR 0008](0008-a-page-is-an-in-process-external-client.md), which made Deployment config build-only and broke the `pbjs` Migration Shim, because most Prebid.js pages set config on the page, often dynamically. See [Which config may page code change at runtime?](https://github.com/JoelPM/prebid-unified/issues/25).

## Considered Options

- **Build-only config with a declared Page Config list** (ADR 0008). The facade then drops most `setConfig` calls with only a warning. A dropped price granularity quietly mis-buckets bids against ad-server line items, and per-page or A/B config can't be copied into a build once.
- **Migration tooling that copies a page's `setConfig` into the Deployment.** This fails for dynamic config, and the shim would still be unfeasible for pages that weren't migrated.
- **A native `setConfig` for a fixed list of keys.** Any fixed list is either too short for real pages or arbitrary. The real line is what the build and the pre-deploy check need to know.

## Consequences

- **Layers:** Deployment config, then account config (Server and Edge), then the Config Override. The Manifest names the last layer that may set each key (`settableBy`, [ADR 0013](0013-operator-config-is-one-key-tree-in-layers.md)). Each layer can lock further keys. A lock narrows the key's JSON Schema (e.g. timeout ≤ 1500 ms), and a full lock narrows it to one constant.
- **Native Browser API:** `pb.configure(patch)` deep-merges a patch and replaces arrays. `pb.config()` returns the effective config, read-only. `auction(req, { config })` overrides config for one auction. The build types the patch from the bundle's config schemas. Each auction takes a snapshot of its config at entrypoint.
- **Invalid or locked keys** are dropped and the earlier value stays. `configure()` never throws: it returns the dropped keys with reasons, logs them and emits a `configRejected` event, the 15th in the catalogue.
- **Runtime choices include** which of a module's assigned Environments runs it (today's `s2sConfig.bidders`) and aliases with their GVL IDs (PBS's `ext.prebid.aliases` / `aliasgvlids`).
- **Handoffs carry overrides.** The receiver applies its own layers and locks: the same locks within a Deployment, and a Delegate's own locks otherwise. It reports every dropped override, the same way it reports undone Work List items. A privacy override (activity controls, consent enforcement, storage permission) crosses a Handoff only if it makes enforcement stricter.
- **The Browser bundle carries validators** compiled only for overridable keys. They count against the Core size budget (ADR 0001), and a fully locked key ships no validator. The weight is unmeasured.
- **The `pbjs` facade forwards `setConfig`, `mergeConfig`, `getConfig` and `readConfig`** through a frozen map from legacy keys to native keys, and forwards `aliasBidder` the same way. A key for a module not in the bundle has no effect, which is parity with Prebid.js. Only keys that need a build change are Known Differences, such as an `s2sConfig` endpoint or an ID Module that isn't in the bundle.
