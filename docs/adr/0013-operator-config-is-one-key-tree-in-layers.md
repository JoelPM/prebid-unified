# Operator config is one key tree, merged in layers and tightened by locks

There is one native config key tree, built from the Manifests: a Core feature's `config` schema sits at the top level under its code, and everything with a Kind sits under `modules.{code}`. The Deployment, account documents, `pb.configure()` and `ext.prebid.config` all write to that same tree. Layers combine as JSON Merge Patches, and each layer can add **Locks** that later layers can't loosen. The Deployment is a data-only TypeScript file evaluated at build; an **Account** is a JSON document read at runtime. See [What does the Operator config look like across its layers?](https://github.com/JoelPM/prebid-unified/issues/26).

```ts
defineDeployment({
  build:  { modules, assign: { ix: ["server", "browser"] } /* , origins, shims */ },
  config: { currency: {…}, floors: {/* settings */}, aliases: {…}, modules: { ix: {…} } },
  locks:  { "auction.timeout": { maximum: 1500 }, "debug": true },
  environments: { server: { config, locks } },
  stagePlans: { server: {…} },
})
// account document: { id, status, config, locks, stagePlans? }
```

## Considered Options

- **A YAML or JSON file read at startup**, as in PBS. Values change without a rebuild, but the module set and assignments need a build anyway, and Browser has no startup file. A `default` account gives Server and Edge the same no-rebuild path.
- **Separate shapes for host config, account config and request options**, as in both PBS Hosts. The same setting then has two or three names, and what a request may override is hard-coded per feature.
- **Overridable keys as an allowlist per layer.** ADR 0009 made keys open unless locked; an allowlist reverses that and has to grow with every new key.
- **Send a Delegate only runtime overrides.** It has never seen the publisher's Deployment, so aliases and bid adjustments would silently not apply.

## Consequences

- **Layer order:** Manifest defaults, Deployment, the Deployment's patch for that Environment, the `default` account, the account, the Config Override. Browser has no account layers. Objects merge deeply, arrays are replaced, and `null` removes an earlier value so the Manifest default applies. Validation is per key, so one bad key never discards the rest of a layer.
- **`settableBy`** in the Manifest names the last layer that may set a key: `build`, `deployment`, `account` or `override` (the default). It replaces ADR 0009's build-only marker. `deployment` excludes the `default` account too.
- **Locks** map a key path to a JSON Schema fragment, or `true` for the current value. All fragments must hold. A violation in the Deployment fails the build; in an account or override the key is dropped and reported.
- **Assignment** is an ordered list. The first Environment the auction can reach from where it entered runs the module, and the next is its Fallback Environment. An override may reorder or shorten the list, never extend it. The pre-deploy check rejects a list whose fallback could never happen.
- **No generic variants** by channel or bidder. A feature that needs them has them in its own schema.
- **Aliases** are one Core key any layer may set. An alias inherits the config and assignment of the module it points to, `modules.{alias}` patches that, and an alias can't point to an alias.
- **Stage Plans** sit beside `config`, because an account's plan replaces the whole plan (ADR 0007) and callers must not reach it.
- **Accounts:** an unknown account runs on `default`, or is rejected if `accounts.required` is set. An inactive one is rejected. If the store is unreachable, Core uses the last known copy; without one it rejects, because running on defaults could skip that account's privacy settings.
- **Secrets** are marked in the Manifest. A Deployment holds only `secret("NAME")` references, resolved by the Platform Binding; an account document may hold a value. No override can set one, and none crosses a Handoff or appears in `pb.config()`, logs or debug output. A Browser Part that reads a secret key fails the build.
- **Floor data is auction input, not config.** Rules come from the page, a fetch or an External Client in `ext.prebid.floors`; config holds only floor settings, plus a static fallback rule set. Fetch URLs must be on a floor provider origin listed in `build` ([ADR 0015](0015-floors-are-resolved-once-and-enforced-by-format.md)). The first Environment with floor data resolves it once, because skip rates and model choice are random, and the result crosses a Handoff as `imp.bidfloor`/`bidfloorcur` with per-bidder imp patches. The receiver enforces those values and runs no rules of its own over them. Prebid.js does this today by sending PBS `floors.enabled: false`.
- **What else crosses a Handoff:** within a Deployment, only runtime overrides. A Delegate also gets the effective config for the bidders and modules on the Work List, plus `aliases`, declarative `bidAdjustments` and page-set currency rates, limited to values that differ from Manifest defaults. The Delegate treats it as a Config Override under its own Locks. The caller's effective privacy config crosses too, but as a gate that can only deny, not as an override ([ADR 0014](0014-privacy-is-gates-that-only-deny.md)). The caller logs a warning if a dropped key shapes prices.
- **Stored requests and profiles are not a config layer.** They hold OpenRTB, and any `ext.prebid.config` in them counts as part of the request's Config Override.
