# Magnite (`rubicon`) against the Adapter contract: findings (PROTOTYPE, throwaway)

```
node prototype/adapter-contract/run.ts --only=rubicon
```

## Which Prebid.js adapter

Prebid.js has two Magnite Adapters:

- **`rubiconBidAdapter.js`** (bidder `rubicon`, 1,275 lines) is the long-standing one, and the bidder code PBS-Go and PBS-Java use. It is really two integrations in one file:
  - **banner** goes to `fastlane.rubiconproject.com/a/api/fastlane.json` as a **GET with a query string**, one request per slot (or grouped by site in "single request" mode, up to 10 slots);
  - **video/native** go as OpenRTB to **Magnite's own Prebid Server** (`prebid-server.rubiconproject.com/openrtb2/auction`).
- **`magniteBidAdapter.js`** (bidder `magnite`, 370 lines) is new: added 2026-03 as "New ORTB Adapter for magnite (rubicon)". It POSTs OpenRTB built with `ortbConverter` + `pbsExtensions` to `fastlane…/prebid-exchange.json`, one request per account/site/media type (max 10 imps), with params moved to `imp.ext.prebid.bidder.dvplus`. It listens to both the `magnite` and `rubicon` configs "for the transition period", so it is the direction of travel.

**Ported:** the Browser part is `rubiconBidAdapter`'s **fastlane GET** (banner, non-SRA). It's the code that's live under the `rubicon` code shared with PBS, and it's the shape most unlike the others (GET, query string, a size-ID table, its own response format). The Server part is PBS-Go's XAPI Adapter.

`magniteBidAdapter` would be a third, OpenRTB Browser part. Its request is PBS-shaped (`ext.prebid.bidder.dvplus`), which is not the Server's XAPI format, so it would still be a separate code file from `server.ts`. Not ported.

## Results

| | Result | Code | Was |
|---|---|---|---|
| Server part vs 15 PBS-Go fixtures | **13 pass, 2 pass\*, 0 KD, 0 fail** | `server.ts` 201 lines | `rubicon.go` 1,125 lines |
| Browser part (fastlane GET) | scenario in `suite.ts`, no oracle | `browser.ts` 168 + `sizes.ts` 118 (data) | `rubiconBidAdapter.js` 1,275 |

Both `pass*` fixtures produced an error where PBS-Go does:
- `no-format-elements`: identical text.
- `invalid-bidder-ext`: Core's schema rejects params that are an array, where PBS-Go reports a JSON unmarshal error.

**Two fixture adaptations, both in `suite.ts`:**
- PBS-Go's test endpoint is the literal `"uri"`, which isn't a URL, and Core refuses undeclared origins. The expected URI is rewritten to the Manifest endpoint.
- PBS-Go's Rubicon calls `ConvertUpTo26` itself. In Prebid Unified the Adapter always gets 2.6, so up-converting is Core's job (entrypoint or a Migration Shim), modelled before Core runs. The `25-26-transition-period` fixture then passes: the Adapter moves `gdpr`/`us_privacy`/`consent`/`schain` back into `ext` for XAPI, exactly as Go does.

PBS-Go's test host config (XAPI user/password/tracker, external URL, empty version) is supplied as Operator `config` and the Core version.

## Contract changes needed (all additive, marked `// v3 (rubicon)`)

1. **`BuildRequestsInput.maxBids?: number`** (`contract.ts`). Multibid is a Core feature, and Core strips `ext.prebid`. PBS-Go Rubicon reads `ext.prebid.multibid[0].maxbids` into `imp.ext.maxbids`; Prebid.js sends `rp_maxbids` from `bidderRequest.bidLimit`. `core-sim.ts` fills it from the multibid entry naming this bidder.
2. **`InterpretResponseInput.imps?: readonly AdapterImp[]`** (`contract.ts`): the imps the sent request covers. PBS-Go applies the per-imp `params.debug.cpmoverride` at response time, and XAPI bodies don't echo params. This is a general gap: any Adapter whose interpretation depends on params needs it. `core-sim.ts` passes the imps matching `sent.impIds`.
3. **`CoreOptions.config` / `CoreOptions.prebidVersion`** (`core-sim.ts`, harness only). Until now `ctx.config` was always `{}`. Magnite is the first port with real Operator config: XAPI credentials, tracker, external URL.

## The five open decisions

1. **The Environment is hidden from code; one code per part allowed: holds.** Magnite is the strongest case yet for one code per part. Fastlane (GET, query string, `ads[]`) and XAPI (OpenRTB 2.5 + `rp`, basic auth) share nothing but `accountId`/`siteId`/`zoneId` and the FPD flattening idea. Neither file branches on Environment.
   - New wrinkle: the Browser part only serves banner. Prebid.js sends Browser video/native to Magnite's PBS, which is a **Delegate Handoff**. The Manifest can't say "this part serves only banner" (`mediaTypes` is per Adapter), so `browser.ts` rejects non-banner imps with an error. **Proposal: per-part `mediaTypes`**, so Core never routes video to the Browser part and the Deployment sends it to a Delegate.
2. **User syncs: data only on Server, optional Browser hook. Fits.**
   - Prebid.js's sync is a fixed iframe URL plus consent, expressible as a template (only `syncHost` config would need `{{config.*}}`).
   - PBS-Go ships no sync URL ("requires configuration"). That's an Operator-config template, which data-only covers.
   - No Browser hook needed.
3. **No PAAPI: no conflict.** Neither Magnite Adapter emits PAAPI output.
4. **Only 200s reach the Adapter: holds.** PBS-Go's 204/400/other handling is exactly Core's default.
5. **Params beside the imp: holds**, with two costs:
   - the response-time params gap (contract change 2);
   - XAPI wants `rp.target` built from params *and* request FPD, which works fine from `AdapterImp`.

## Known Differences

None needed for the fixtures. Differences the port makes vs the Hosts, outside fixture coverage:

- **Server: request-level `ext.prebid.bidders.rubicon.debug.cpmoverride`** is gone, because Core strips `ext.prebid`. Per-imp `params.debug.cpmoverride` still works (contract change 2). If kept, Core would need to pass this bidder's `ext.prebid.bidders.<code>` block, a general PBS feature.
- **Server: a missing floor rate.** Core drops the floor, where PBS-Go fails that imp with "Unable to convert provided bid floor currency".
- **Server: `pbs_url` comes from module config.** It's really a Deployment fact (the Server's public URL). If other Adapters want it, it belongs in `ctx`.
- **Browser: no single-request (SRA) mode.** Not ported. It would group by `siteId` into ≤10-slot requests, which the contract allows (any number of requests, `impIds` each), and match `ads[]` back to slots by order and `impression_id`.
- **Browser: `rand=` is Core's `ctx.uuid()`, not `Math.random()`.** Same purpose, deterministic in tests.
- **Browser: values that came from globals now come from OpenRTB.**
  - `p_screen_res` from `device.w/h` (was `window.screen`);
  - `rp_hard_floor` from Core's converted `imp.bidfloor` (was `getFloor()`);
  - `ppuid` from `user.id` (was `config.getConfig('user.id')`);
  - `tg_fl.eid` from `adUnitCode`.
- **Browser: FPD flattening is a subset** of `applyFPD`: `ext.data`, params, `imp.ext.data` and `adserver`, but not the segtax→`tg_v.iab`/`tg_i.iab` paths, nor DSA.
- **Browser: video/native are not handled.** See decision 1.
- **Browser: `rubiconTargeting` dropped.** Prebid.js builds it from `ad.targeting`, but nothing anywhere reads it (dead code).
- **Browser: `us_privacy` stays double-encoded**, `encodeURIComponent` twice, as Prebid.js does. That's probably a Prebid.js bug, kept for parity.

## Surprises

- **Prebid.js's `rubicon` Adapter already does a Handoff.** For video/native it posts OpenRTB to Magnite's hosted Prebid Server, inside an Adapter. In Prebid Unified that's the Delegate Handoff from ADR 0003, so a chunk of the "Adapter" becomes Deployment config.
- **PBS-Go's Rubicon iterates imps through a Go map**, so with several imps the request order is random. Every fixture has one imp, so the tests never see it. The port keeps input order.
- **PBS-Go turns an empty FPD array into JSON `null`.** An empty array passes both the "all strings" and "all bools" checks, and ends up as a nil slice. The port reproduces this to stay JSON-equal.
- **PBS-Go re-marshals `bid.ext` through `{prebid, bidder}`**, silently dropping every other top-level `bid.ext` key whenever it adds `meta`. The port reproduces this. It's a candidate Known Difference: Core should keep the bidder's `ext`.
- **Secrets in module config:** XAPI basic-auth credentials are Operator config the Browser part must never receive. The Manifest marks `password` with `x-secret`, and the contract should guarantee that a part only gets the config keys it declares.
