# Typed OpenRTB 2.6 models for TypeScript, and how the Hosts type `ext`

Research for [#19](https://github.com/JoelPM/prebid-unified/issues/19) (map: [#1](https://github.com/JoelPM/prebid-unified/issues/1)). Terms follow [`GLOSSARY.md`](../../GLOSSARY.md). Facts only; no recommendation.

Sources, as of 2026-12-19:

- the npm registry (`npm view`, and the published tarballs read with `npm pack`);
- GitHub repos via the GitHub API;
- the local Host clones: Prebid.js `11.55.0-pre` (2026-11-30), PBS-Go `github.com/prebid/prebid-server/v4` (2026-11-19), PBS-Java (2026-11-30);
- the `github.com/prebid/openrtb/v20` Go module, v20.3.0 from the Go module cache and v20.4.0 from the Go proxy.

Host paths are relative to each clone.

## Answer in brief

- **IAB Tech Lab publishes no TypeScript types and no JSON Schema for OpenRTB 2.6.** Its machine-readable 2.x artifact is `openrtb.proto` in `InteractiveAdvertisingBureau/openrtb2.x`, kept "in lockstep" with the spec. In that proto `ext` is a nested `Ext` message holding Protocol Buffer extensions in ranges allocated per organisation.
- **One maintained community package covers 2.6: `iab-openrtb`** (with `iab-adcom` and `iab-native`, all MIT, from the `hogekai/iab-types` monorepo). It is hand-written against spec copies in the repo and checked by vitest type tests. It tracks 2.6 up to the 202606 release plus SupplyChain 1.1. Every interface has `ext?: Record<string, unknown>`. It ships no runtime validation; the only runtime values are enum constants. It has one main author. Prebid.js already depends on it, and the two most recent feature PRs (2026-11-17) came from the GitHub user `patmmccann`.
- **The other TypeScript packages** cover 2.3, 2.5 or 3.0, have not been released since 2019–2023, or are not type packages. `@nextad/openrtb` (same npm maintainer as `iab-openrtb`) adds Zod schemas for 2.6 but has had one release (0.1.0, 2025-02) and its GitHub org no longer resolves. `rtblint-core` is a maintained runtime linter (Rust compiled to WASM) for 2.x payloads that includes a `prebid-server` profile, but it provides no model types.
- **Prebid.js** builds its OpenRTB types on `iab-openrtb/v26`. It narrows `ext` by intersection (`Ext & { ... }`, where `Ext = { [key: string]: unknown }`) at a few places. Of `ext.prebid` it types only `bid.ext.prebid.deal`. The S2S request's `ext.prebid` is built untyped in JS. Bidder params are typed per Adapter by declaration merging into a `BidderParams` interface.
- **PBS-Go** uses Prebid's own Go library, `prebid/openrtb`, where every `Ext` is `json.RawMessage` (opaque bytes). Typed contracts for `ext` and `ext.prebid` live in `openrtb_ext` as structs. A `RequestWrapper` decodes them lazily and re-encodes them. Bidder params stay raw until they are checked against a per-bidder JSON Schema (draft-04) and then unmarshalled into an `ExtImp<Bidder>` struct.
- **PBS-Java** keeps its own hand-written OpenRTB classes in-repo (`com.iab.openrtb`). `ext` is a typed `Ext*` class on 11 top-level objects (all but one extend `FlexibleExtension`, which keeps unknown keys) and a Jackson `ObjectNode` everywhere else, including `Imp.ext` and `Bid.ext`. Bidder params follow the same JSON-Schema-then-typed-class pattern as Go.

## 1. What IAB Tech Lab publishes

| Artifact | Where | Form | `ext` |
|---|---|---|---|
| OpenRTB 2.6 spec | `InteractiveAdvertisingBureau/openrtb2.x` `2.6.md` | Markdown | "Placeholder for exchange-specific extensions" |
| OpenRTB 2.x proto | same repo, `proto/src/main/com/iabtechlab/openrtb/v2/openrtb.proto` | Protocol Buffers, `edition = "2023"`, Apache-2.0 header | `Ext ext = 99;` with `message Ext { extensions 500 to max; }` on every extensible object |
| AdCOM enums as proto | `IABTechLab/adcom-proto` (last push 2024-10-16) | Protocol Buffers | n/a |
| Older protos / Java models | `IABTechLab/openrtb-proto` (2022), `IABTechLab/openrtb-proto-v2` (Java, 2025-10), `InteractiveAdvertisingBureau/openrtb-model` (Java, 2020) | | |

- No TypeScript or JSON Schema artifact exists in either IAB GitHub org (`InteractiveAdvertisingBureau`, `IABTechLab`). Checked by listing all repos in both orgs on 2026-12-19.
- Releases: 2.6 is updated by dated releases. The latest are `2.6-202611` (2026-11-18: SupplyChain 1.1, JSONPath locations for every object, CTV ad-portfolio guidance) and `2.6-202606` (2026-06-11: `content.realtime`, `content.firstbroadcast`, `livestream` redefined) (GitHub releases of `openrtb2.x`). The change log in `2.6.md` Appendix B defers to the Releases page from 202303 on.
- The proto's `ext` model (`openrtb.proto` lines 22–40): "OpenRTB extensions ("ext" fields in the spec & JSON representation) are represented here by Protocol Buffer extensions." IDs 1–499 are IAB-defined and 500–999 are unclaimed prototype space. Blocks of 1000 are claimed per organisation (Google 1000–1999, Amazon 2000–2999, Index Exchange 3000–3999, OpenX 4000–4999). The proto uses `google.protobuf.Value` for free-form JSON inside the Protected Audience objects (`pbs`, `config`).
- Proto README: booleans that are integers in JSON are booleans in proto, and enums are plain integers. Commits to `proto/` continue (most recent 2026-11-19, "Updates for 202611 release").

## 2. TypeScript packages

### 2.1 Summary table

Release dates are from `npm view <pkg> time`. "2.6 coverage" was checked by grepping the published `.d.ts` for fields added in each 2.6 release.

| Package | Latest (date) | License | Versions | 2.6 coverage | How built | `ext` type | Runtime validation |
|---|---|---|---|---|---|---|---|
| `iab-openrtb` | 2.2.0 (2026-11-17) | MIT | 2.5, 2.6, 3.0 entry points | through 2.6-202606 + SupplyChain 1.1 | hand-written | `ext?: Record<string, unknown>` | none (enum consts only) |
| `iab-adcom` | 2.0.1 (2026-03-15) | MIT | AdCOM 1.0 | n/a | hand-written | `ext?: Record<string, unknown>` | none (enum consts only) |
| `iab-native` | 1.0.1 (2026-03-15) | MIT | Native 1.2 | n/a | hand-written | `Record<string, unknown>` | none |
| `@nextad/openrtb` | 0.1.0 (2025-02-03, only release) | MIT | 2.6 (`./schema/v26`, `./builder/v26`) | not checked | Zod schemas; peer-depends on `iab-openrtb@^1`, `iab-adcom@^1`, `zod@^3` | `z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>` | Zod |
| `@clearcodehq/openrtb` | 1.0.1 (2021-10-04) | MIT | 2.5, 3.0 | none | hand-written | `Record<string, unknown>` / `RawRecord` | README claims "build and validate" |
| `@bidster/openrtb` | 1.0.1 (2023-08-11) | MIT | 2.5, 3.0 | none | near-copy of `@clearcodehq/openrtb` (same `lib/` layout; `video.d.ts` differs) | same | same |
| `@mdnx/openrtb-types` | 1.0.0 (2019-07-04) | MIT | 2.5 | none | hand-written | `ext?: any` | none |
| `openrtb-types` | 1.0.1 (2017-09-09) | MIT | 2.5 | none | hand-written | not checked | none |
| `@missena/openrtb-types`, `@alex-gramm/openrtb-types` | 0.1.0 (2023-01) / 1.0.2 (2022-01) | MIT | 2.5 | none | hand-written | not checked | none |
| `openrtb` (Avocarrot) | 3.6.1 (published 2017) | MIT | 2.3 | none | JavaScript builders | n/a | AJV JSON Schema (`lib/validator.js`) |
| `rtblint-core` | 0.14.11 (2026-12-14) | Apache-2.0 | 2.0 through "the monthly 2.6 releases" | n/a (not types) | Rust core compiled to WASM | n/a | yes: rule-based linter with version-aware rules and vendor "profiles", including `prebid-server` |
| `@mixpeek/openrtb` | 1.0.2 (2026-01-12) | MIT | | n/a | not a model package: "non-normative reference implementation" of a content-enrichment client | n/a | n/a |

Also found: a JSON Schema for 2.6, `klaussilveira/openrtb-json-schema` (MIT, 1 star, last push 2025-05-05; `schema.json`, not on npm).

### 2.2 `iab-openrtb` / `iab-adcom` / `iab-native` in detail

- **Repo:** `hogekai/iab-types`, a pnpm monorepo with `packages/types-iab-{openrtb,adcom,native}`, `specs/` ("IAB spec documents (for cross-checking)") and `tests/` ("vitest type tests"; `tests/openrtb.test.ts`, `tests/adcom.test.ts`). These are from the repo's `CLAUDE.md`. MIT, not archived, 2 stars, 0 open issues on 2026-12-19.
- **Hand-written:** `CLAUDE.md` § Type Accuracy says "Type definitions follow the spec documents in `specs/`. Check changes against the relevant spec." There is no generator in the tree. The build is `tsup` (plus `tsc --emitDeclarationOnly` for adcom).
- **Deprecated fields are left out:** "Deprecated fields may be omitted even if they are still in the spec (an intentional design decision)" (`CLAUDE.md`). Prebid.js re-adds `video.placement` and `video.sequence` for this reason (`src/types/ortb/request.d.ts:23`).
- **`ext`:** "Every interface has `ext?: Record<string, unknown>` (the IAB extension convention)" (`CLAUDE.md`, Key Patterns). The interfaces are not generic over `ext`, so narrowing it means intersecting or extending (see §3.1).
- **Enums:** `as const` objects plus a same-named type ("gives both runtime values and literal types"). AdCOM is namespaced (`AdCOM.Media`, `AdCOM.Context`, `AdCOM.Placement`). OpenRTB has per-version entry points `iab-openrtb/v25`, `/v26`, `/v30` (`package.json` `exports`). `iab-openrtb` 2.2.0 depends on `iab-adcom` 2.0.1 exactly.
- **2.6 coverage, checked in `dist/BidRequest-*.d.ts` of 2.2.0.** Present:
  - base 2.6: `rwdd`, `ssai`, `cattax`, `langb`, `sua`, `kwarray`, `eids`, `mtype`, `rqddurs`, `podid`, `podseq`, `poddur`, `maxseq`, `slotinpod`, `mincpmpersec`, `inventorypartnerdomain`, `gpp`, `gpp_sid`, `qty`, `dooh`;
  - 202303: `refresh`, `refsettings`;
  - 202309: `acat`, `durfloors`;
  - 202402: `poddedupe`;
  - 202409: `inserter`, `matcher`, `mm`;
  - 202501: `gtax`, `genres`;
  - 202505: `cids`;
  - 202606: `realtime`, `firstbroadcast`;
  - SupplyChain 1.1: `complete: 0 | 1 | 2`.

  Not present: community extensions such as `dsa` (the `ext.dsa` extension). Not checked: any 202611 change other than SupplyChain 1.1 (the release otherwise adds JSONPath documentation and guidance).
- **Maintenance:**
  - `iab-openrtb` has 24 versions since 2024-12-25: 1.0.0 (2025-02-03), 1.0.1 (2025-03-01), 2.1.0 (2026-03-15) and 2.2.0 (2026-11-17). 2.0.0 was never published (CHANGELOG).
  - Contributors: `hogekai` (43 commits) and `patmmccann` (2). PRs #1 (SupplyChain `complete = 2`) and #2 (2.6-202606 Content fields) were opened by `patmmccann` and merged 2026-11-17.
  - Releases go through changesets and a tag-triggered GitHub Action that publishes "with provenance"; the npm registry has an SLSA provenance attestation for 2.2.0.
  - npm maintainer: `kaihogehoge` (the same maintainer as `@nextad/openrtb`).
  - Predecessor repos `hogekai/openrtb-typings` and `hogekai/openrtb` are archived. Their READMEs point to `iab-types`.
- **Size:** the `v26` request types are 929 lines of `.d.ts`; the response and entry point are another 269. `iab-native` v1.2 is 545 lines.

## 3. How the Hosts type `ext` and `ext.prebid`

### 3.1 Prebid.js

- **Base types.** `package.json` depends on `iab-openrtb ^2.1.0`, `iab-adcom ^2.0.1` and `iab-native ^1.0.1`; the lockfile has 2.1.0 / 2.0.1 / 1.0.1. The OpenRTB types live in `src/types/ortb/`:
  - `common.d.ts`: `export type Ext = { [key: string]: unknown }`, `Extensible = { ext?: Ext }`, `BooleanInt = 0 | 1`.
  - `request.d.ts`: `ORTBRequest extends BidRequest` (from `iab-openrtb/v26`). It narrows `source.ext` to `Ext & { tidSource }` and `ext` to `Ext & { dsa?: DSARequest }`. `ORTBImp = Imp & { video?: ... placement/sequence, ext?: Ext & { tid?, tidSource? } }`.
  - `response.d.ts`: `ORTBBid extends Bid` with `ext: Ext & { dsa?, dchain?, prebid?: Ext & { deal?: DealExt } }`. `ORTBSeatBid` and `ORTBResponse` narrow the arrays to `ORTBBid`.
  - `ext/dsa.d.ts`, `ext/dchain.d.ts`, `ext/deal.d.ts`: hand-written types for the DSA community extension, DemandChain 1.0 and `bid.ext.prebid.deal`.
  - `native.d.ts` re-exports `iab-native` types.
- **Where `ext.prebid` is typed:** only `seatbid[].bid[].ext.prebid.deal` (`src/types/ortb/response.d.ts:11`). The S2S request's `ext.prebid` (`aliases`, `createtids`, `as`, `bidderconfig`, `schains`, the per-imp `ext.prebid.bidder.<code>`, …) is assembled with `deepSetValue` in `modules/prebidServerBidAdapter/ortbConverter.js` (lines 50–240), a JS file, so it is not type-checked.
- **First-party data** in config and on ad units is typed as `DeepPartial<ORTBRequest>` / `DeepPartial<ORTBImp>` (`src/config.ts:287`, `src/adapterManager.ts:162`, `src/adUnits.ts`).
- **Bidder params** (which reach PBS as `imp.ext.prebid.bidder.<code>`) are typed by declaration merging. `src/adUnits.ts:41` declares an empty `interface BidderParams`. Each Adapter adds `declare module '../src/adUnits' { interface BidderParams { '<code>': <Params> } }`, which 152 files in `modules/` do (e.g. `modules/33acrossBidAdapter.d.ts:30`). `AdUnitBidderBid<B>.params` resolves to that type, or to `Record<string, unknown>` for unknown bidders (`src/adUnits.ts:78`).
- **Strictness:** `tsconfig.json` has `"strict": false` for the sources ("the sources are not strict yet"). `tsconfig-strict.json` type-checks the emitted declarations strictly "as a consumer sees them". By file count, `modules/` has 702 `.js` and 120 `.ts` files, and `src/` has 22 `.js` and 62 `.ts`.
- **Runtime validation:** no schema validation of OpenRTB. Adapter params are checked by each Adapter's `isBidRequestValid` function (`src/adapters/bidderFactory.ts:149`, called at `:407`).

### 3.2 PBS-Go

- **Model library:** `github.com/prebid/openrtb/v20` (Apache-2.0). Its README says it "was originally developed by mxmCherry under The Unlicense license … no longer maintained" and that "Prebid.org's efforts to continue development are offered under the Apache 2.0 license." PBS-Go pins **v20.3.0** (`go.mod:31`, published 2024-12-12). The latest is v20.4.0 (2026-05-14).
  - Packages: `openrtb2` (2.5/2.6), `openrtb3`, `adcom1`, `native1`.
  - Hand-written, following README conventions. Enums are typed per section with named constants, and pointer/`omitempty` choices follow a table keyed on whether zero or absent has meaning.
  - 2.6 coverage, checked by JSON tag: v20.3.0 has `poddedupe`, `inserter`/`matcher`/`mm`, `rwdd`, `ssai`, `qty`, `dt`, `refresh`. Neither v20.3.0 nor v20.4.0 has `gtax`, `genres` (202501), `cids` (202505) or `realtime`/`firstbroadcast` (202606).
- **`ext` in the model:** every `Ext` field in `openrtb2` is `json.RawMessage` (38 non-test occurrences, e.g. `openrtb2/bid_request.go:264`, `imp.go:236`, `bid.go:353`). The library itself never interprets `ext`.
- **Typed `ext` contracts: `openrtb_ext/`** (311 files, of which ~285 are `imp_<bidder>.go`). `doc.go`: "Package openrtb_ext defines all the input validation for Prebid Server's extensions to the OpenRTB 2.5 spec. Most of these are defined by simple contract classes."
  - `ExtRequest{ Prebid ExtRequestPrebid; SChain *openrtb2.SupplyChain }` (`request.go:38`) is the "contract for bidrequest.ext".
  - `ExtRequestPrebid` (`request.go:44`) is a struct of 32 fields. Some are typed structs (`Targeting`, `Cache`, `Floors`, `MultiBid`, `BidAdjustments`, …). Others stay raw `json.RawMessage` (`BidderParams`, `Events`, `Passthrough`, `Analytics` values).
  - `ExtImpPrebid` (`imp.go:28`): `Bidder map[string]json.RawMessage`, `Passthrough json.RawMessage`, stored request/response refs, `Options`.
  - Others: `ExtBid`/`ExtBidPrebid` (`bid.go`), `ExtBidResponse` (`response.go`), `ExtUser`, `ExtRegs`, `ExtDevice`, `ExtSite` (one file each).
- **`RequestWrapper`** (`openrtb_ext/request_wrapper.go:14–35`) wraps `*openrtb2.BidRequest` "to provide a storage location for unmarshalled ext fields, so they will not need to be unmarshalled multiple times".
  - It has getters per object (`GetRequestExt`, `GetUserExt`, `GetDeviceExt`, `GetRegExt`, `GetSiteExt`, `GetAppExt`, `GetDOOHExt`, `GetSourceExt`, `GetImp()` → `ImpWrapper`).
  - Each `*Ext` holds the full `ext map[string]json.RawMessage` plus typed fields (e.g. `RequestExt.prebid *ExtRequestPrebid`) and dirty flags (`request_wrapper.go:751`). `RebuildRequest()` writes the dirty parts back to JSON.
  - The doc comment says `SetExt()` on the raw map "is a strong hint that the ext object should be extended". The methods are "not thread safe".
- **Bidder params:**
  - `adapters/bidder.go:22`: Adapters may assume `Imp.Ext` is `{"bidder": params}` "where "params" has been validated against the static/bidder-params/{bidder}.json JSON Schema".
  - `ExtImpBidder.Bidder` is `json.RawMessage` (`adapters/bidder.go:138`). Each Adapter unmarshals it into its `openrtb_ext.ExtImp<Bidder>` struct (e.g. `ExtImpAppnexus`, `openrtb_ext/imp_appnexus.go`, used at `adapters/appnexus/appnexus.go:40`).
  - Validation is `BidderParamValidator` (`openrtb_ext/bidders.go:769`), built on `xeipuuv/gojsonschema` and called at `ortb/request_validator.go:133`. The schemas are 285 files in `static/bidder-params/` and declare draft-04 (e.g. `appnexus.json:2`).

### 3.3 PBS-Java

- **Model:** hand-written Lombok `@Value`/`@Builder` classes inside PBS-Java, in package `com.iab.openrtb.request|response` (44 request classes). They are not an external library. 2.6 fields such as `rwdd`, `ssai`, `qty`, `dt`, `refresh` (`Imp.java:138–171`), `poddedupe`, `gtax`, `genres`, `cids`, `realtime`, `firstbroadcast` and EID `inserter`/`matcher`/`mm` are all present.
- **`ext` is typed on 11 objects and untyped on the rest:**
  - Typed `Ext*` classes on `BidRequest` (`ExtRequest`), `App`, `Site`, `Device`, `User`, `Regs`, `Source`, `Publisher`, `Geo`, `Dooh` and `BidResponse` (`ExtBidResponse`).
  - Jackson `ObjectNode` everywhere else, including `Imp.ext` (`Imp.java:176`), `Bid.ext` (`response/Bid.java:237`), `SeatBid`, `Banner`, `Video`, `Content`, `Data`, `Eid`, `Deal` and `SupplyChain`.
- **`FlexibleExtension`** (`org/prebid/server/proto/openrtb/ext/FlexibleExtension.java`) is an abstract base with a `Map<String, JsonNode>` filled by `@JsonAnySetter`/`@JsonAnyGetter`, so keys a class does not model survive a round trip. Every typed request-side `Ext*` above extends it. `ExtBidResponse` does not.
- **`ext.prebid`:**
  - `ExtRequest extends FlexibleExtension { ExtRequestPrebid prebid; }` ("Defines the contract for bidrequest.ext").
  - `ExtRequestPrebid` (37 fields) mixes typed classes with raw `ObjectNode`/`JsonNode` (`bidadjustments`, `events`, `bidders`, `biddercontrols`, `bidderparams`, `kvps`, `analytics`, `passthrough`).
  - `ExtImp { ExtImpPrebid prebid; ExtImpContext context; }` is read out of `Imp.ext` on demand. `ExtImpPrebid.bidder` is an `ObjectNode`.
- **Bidder params:** generic `ExtPrebid<P, B>` (`proto/openrtb/ext/ExtPrebid.java`): "Each bidder should specify their corresponding ExtImp{Bidder} class as a type argument … Bidder implementations may safely assume that this extension has been validated by their parameters' schema." 215 of 285 `bidder/` packages declare a `TypeReference<ExtPrebid<?, ExtImp<Bidder>>>`. The JSON Schemas (274 files in `src/main/resources/static/bidder-params/`) are checked by `org.prebid.server.validation.BidderParamValidator` using `networknt` `JsonSchemaFactory` at `SpecVersion.VersionFlag.V4`.

### 3.4 Side by side

| | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| OpenRTB model source | npm `iab-openrtb/v26` (community) | `prebid/openrtb/v20` (Prebid-owned library) | in-repo `com.iab.openrtb` classes |
| Base `ext` type | `Record<string, unknown>` | `json.RawMessage` | `ObjectNode`, or a typed `Ext*` on 11 objects |
| How `ext` is narrowed | type intersection at the use site (`Ext & {...}`) | separate `openrtb_ext` structs + `RequestWrapper` lazy decode | typed `Ext*` classes extending `FlexibleExtension`; `ObjectNode` converted on demand |
| `ext.prebid` typed? | only `bid.ext.prebid.deal` | yes, request/imp/bid/response structs, some sub-fields raw | yes, request/imp/bid/response classes, some sub-fields raw |
| Unknown `ext` keys preserved | yes (open record) | yes (`ext map[string]json.RawMessage` kept alongside typed fields) | yes on `FlexibleExtension` and `ObjectNode` |
| Bidder params type | `BidderParams` interface, augmented by declaration merging per Adapter | `json.RawMessage` → `ExtImp<Bidder>` struct | `ObjectNode` → `ExtPrebid<?, ExtImp<Bidder>>` |
| Bidder param runtime check | Adapter's `isBidRequestValid` | JSON Schema draft-04 (`gojsonschema`) | JSON Schema V4 (`networknt`) |
| Generic OpenRTB runtime validation | none | hand-coded request validation in `ortb/` (not surveyed here) | not surveyed here |

## Open questions not answered here

- Whether `iab-openrtb`'s interfaces can be narrowed by module augmentation, as opposed to intersection, without TypeScript rejecting a re-declared `ext` property. This was not tested.
- Whether the Go and Java bidder-param JSON Schemas match field for field (285 vs 274 files). Not compared.
- Download counts and dependents for the npm packages. Not collected.
