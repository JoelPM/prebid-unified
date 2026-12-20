# Modules declare themselves in a data-only Manifest with JSON Schema

Every module, whether a Vendor Module or Core, declares itself in a **Manifest**. The Manifest is data only, written in TypeScript (`satisfies Manifest`) so it is type-checked, evaluated at build time and kept separate from the module's code. The build, the pre-deploy Capability check and the Operator's Deployment config all need to know what a module is, where it can run, what it touches and what it accepts, and none of them should have to load the module's code to find out. Params and config are declared as JSON Schema, and TypeScript types are generated from them. See [What does a Vendor Module declare about itself?](https://github.com/JoelPM/prebid-unified/issues/15).

## Considered Options

- **Declarations on the code object**, like the Prebid.js `spec` (`code`, `gvlid`, `supportedMediaTypes`). This couples reading a declaration to loading code for an Environment, and the pre-deploy check runs before any bundle exists.
- **A TS schema library (zod, valibot) for params.** It is not serializable, not language-neutral, and Browser would ship its runtime. Both PBS Hosts already validate bidder params with draft-04 JSON Schema, one file per bidder.
- **Plain TS types for params.** These can't be checked at runtime, and params arrive in requests.

## Consequences

- The Manifest header holds the module code, owner, the module's version, the Public API range it targets and, for Vendor Modules, exactly one Kind. Only Core may leave out Kind (currency, floors, Migration Shims, Prebid Cache). A Vendor's white-label aliases are separate Manifests with `aliasOf`.
- Parts are keyed by Environment, never by Platform. Each part lists its Capabilities and its fetch origins. An origin is fixed, templated from `config`, or a subdomain wildcard under a named domain. A host chosen entirely by params is not allowed, which turns a handful of Adapters (3 in PBS-Go) into config changes or Known Differences.
- Validators are compiled at build time. Static config is validated before deploy, and params at entrypoint. Invalid params drop the bidder for that ad unit. Invalid runtime account config skips the module for that auction. Both record an outcome.
- Privacy is a GVL ID plus an inline Device Storage disclosure in the IAB TCF format. Activity controls derive from the declared Capabilities.
- Each Kind adds its own typed section to the Manifest, defined in that Kind's contract.
