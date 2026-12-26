# Prebid Unified

One Prebid codebase, written in one language, that replaces Prebid.js, PBS-Go and PBS-Java and runs in the browser, on servers and at the edge.

## Language

**Environment**:
A kind of place Prebid Unified runs: **Browser**, **Server** or **Edge**.
_Avoid_: platform, runtime, target, host

**Host**:
One of today's Prebid codebases that Prebid Unified replaces or learns from: Prebid.js, PBS-Go, PBS-Java, Trusted Server.
_Avoid_: using it for an Environment or for Prebid Unified itself

**Operator**:
Whoever deploys Prebid Unified and chooses which Vendor Modules it runs: a publisher, a PBS host company, or anyone else running Prebid.
_Avoid_: publisher (too narrow), host company (collides with Host), deployer

**Core**:
The code Prebid.org owns, whether always on or optional, such as the auction, the OpenRTB request pipeline, currency or SharedID.
_Avoid_: framework, base, "always included" (some Core is opt-in)

**Vendor**:
Any party other than Prebid.org that owns a Vendor Module, typically a company an Operator has a business relationship with, e.g. an SSP, an identity provider or a data provider.
_Avoid_: partner (vague), contributor, bidder (for the company as a whole)

**Vendor Module**:
Code a Vendor owns that an Operator opts into, usually because the Operator has a business relationship with that Vendor. It reaches Core only through the Public API.
_Avoid_: contribution, integration, plugin

**Kind**:
The shape of a module, from a closed list: Adapter, ID Module, RTD Module, Analytics Module, Video Provider, Ad Server Module and Stage Module. Kind is independent of ownership: SharedID is a Core ID Module. Each Vendor Module is exactly one Kind.
_Avoid_: type, category

**Manifest**:
The data a module declares about itself, separate from its code: identity, Kind, owner, versions, its part for each Environment with the Capabilities and fetch origins that part uses, its params and config schemas, and its privacy disclosures. Every Core feature has one too, with or without a Kind.
_Avoid_: spec (Prebid.js's name for an Adapter's code object), bidder-info, descriptor

**Part**:
The piece of a module's Manifest for one or more Environments: the code it runs there, its Capabilities, fetch origins and Device Storage keys, and any Kind-specific settings that differ by Environment. A module can be assigned only to Environments it has a Part for. Code never learns which Environment it runs in; when behavior must differ, Parts name different code.
_Avoid_: profile, extension, variant, target

**Request Rule**:
What a module's Part declares about how many fetches it makes in one auction. For an Adapter it is a shape (one per auction, one per imp, one per imp per media type, chunks of imps, or unbounded); for other Kinds, a fixed maximum. Callers use it to plan which work fits where.
_Avoid_: fetch count, request limit, fan-out (that's the auction's, not one module's)

**Public API**:
The documented, versioned contracts Vendor Modules build against, including any hook registration; only Public API types cross it. Core may use it too, and also has internal contracts that are not Public API.
_Avoid_: SPI, extension point, hook (for the whole contract)

**Adapter**:
The kind of module that translates between an auction and one bidder's API: validating params, building outgoing requests, interpreting bid responses.
_Avoid_: bidder (that's the demand partner itself), integration, connector

**Platform**:
A specific runtime inside an Environment, such as Node, Bun, Deno, Cloudflare Workers, Fastly Compute or a web browser.
_Avoid_: runtime (vague), Environment (that's the kind of place, not the product)

**Platform Binding**:
The Core code that implements the Capabilities on one Platform. Core calls Platform APIs only through a Platform Binding.
_Avoid_: platform adapter (collides with Adapter), shim, driver

**Fetch Limit Profile**:
A Platform's declared limits on outbound fetches: how many may be open at once and how many one execution may make. Core plans and orders fetches against it; Vendor Modules never see it.
_Avoid_: quota, rate limit, budget (that's what's left of it in one auction)

**Capability**:
A service Core needs from a Platform, behind an interface Core owns: outbound fetch, key/value storage, Device Storage, clock, Deferred Work, logging and metrics, and in Browser only Rendering, Script Loading and Consent Collection. Geo is optional.
_Avoid_: feature (that's what Core and Vendor Modules provide), service

**Deployment**:
The set of Environments one Operator configures together in one config. Each Core feature and Vendor Module is assigned to one or more Environments in it, and Core carries data between Environments as OpenRTB.
_Avoid_: placement (collides with OpenRTB), install, instance

**Handoff**:
One Environment passing part of an auction to another Environment, in the same Deployment or run by a Delegate, which returns its bids for the caller to pick winners from. The caller can take back any work the receiver doesn't do; an External Client can't.
_Avoid_: forwarding, proxying

**Delegate**:
An Operator that runs an Environment for other Operators' Deployments, e.g. a host company running a Server for many publishers. The Delegate's Environment belongs to the Delegate's own Deployment and applies the Delegate's config.
_Avoid_: host (collides with Host), host company (as a term), partner

**Backpressure**:
A receiving Environment declining work, because it is overloaded or at a Platform limit, so that its caller takes the work on instead.
_Avoid_: throttling, degradation (nothing degrades: work moves)

**Fallback Environment**:
The second Environment a Core feature or Vendor Module is assigned to in a Deployment, which runs it when the preferred Environment applies Backpressure. In any one auction a module runs in exactly one of them.
_Avoid_: backup, secondary placement

**Work List**:
What a caller asks a receiver to do in a Handoff: the bidders to call, with their params, and the modules to run. The receiver reports any part of it that it didn't do.
_Avoid_: plan, task list, execution plan (PBS's name for Stage ordering)

**External Client**:
Software outside Prebid Unified that calls a Server or Edge Environment through an external contract and brings its own Capabilities, e.g. AMP, Prebid Mobile, a CTV player or an ad server.
_Avoid_: caller, consumer, integration

**Migration Shim**:
Opt-in Core code that translates one of a Host's external contracts, frozen at a named Host version, to and from Prebid Unified's own external contract, e.g. PBS's `/openrtb2/auction` or the `pbjs` page API. It has no auction behavior of its own.
_Avoid_: compatibility mode, legacy layer, adapter, shim (alone)

**Stage Module**:
The general Kind: a module that runs at named stages of the auction pipeline and returns changes or rejections, but never creates bids. Ad-quality scanning and bid filtering are Stage Modules.
_Avoid_: hook module, general module, plugin

**Stage**:
A named point in the auction pipeline where Stage Modules run, from a fixed list that is the same in every Environment: entrypoint, raw_auction_request, processed_auction_request, bidder_request, raw_bidder_response, processed_bidder_response, all_processed_bid_responses, auction_response, exitpoint.
_Avoid_: hook point, hook (for the stage itself)

**Hook**:
One function of a Stage Module, registered at exactly one Stage under a hook code. A Stage Module may have several Hooks, at one Stage or at several.
_Avoid_: hook implementation, handler, callback

**Change Set**:
The changes a module returns, as data, instead of mutating what it was given. Core decides whether and when to apply them.
_Avoid_: mutation, patch (alone), update

**Stage Plan**:
The Operator's ordering of Hooks at each Stage: groups that run in sequence, with a timeout each, and Hooks that run in parallel inside a group. It is set per Environment and may be replaced for one account.
_Avoid_: execution plan (PBS's name), hook sequence, pipeline config

**ID Module**:
The Kind of module that supplies an ID for the user, as OpenRTB `eids`. Core stores the ID and decides when to fetch it again.
_Avoid_: user ID submodule, identity provider (that's the company), ID system

**RTD Module**:
The Kind of module that adds real-time data to an auction before bidders are called, and may supply ad server targeting.
_Avoid_: RTD provider, RTD submodule, data provider (that's the company)

**Video Provider**:
The Kind of module that integrates a video player with the auction.
_Avoid_: player adapter, video module

**Ad Server Module**:
The Kind of module that turns winning bids into an ad server's request, e.g. ad-server key-values or a video ad tag URL.
_Avoid_: ad server adapter, ad-server video

**Ad Unit**:
A place on a page that an auction fills, expressed as an OpenRTB imp: `imp.id` is the ad unit code and its bidders and params sit in `imp.ext.prebid.bidder`. Prebid.js's `mediaTypes`/`bids[]` shape exists only in the `pbjs` Migration Shim.
_Avoid_: slot (that's the ad server's), placement, tag

**Config Override**:
Config a caller sets at runtime for its own auctions: page code in Browser, or an External Client's request. It applies over the Deployment's and the account's config, and only to keys nobody has locked.
_Avoid_: page config, runtime config, setConfig

**Floor**:
The lowest price a bid may have for its imp, media type and size. The **enforced** Floor is what the publisher will accept after bid adjustments; the **signalled** Floor is what a bidder is told, raised or lowered to allow for that bidder's adjustment. Unqualified, it means the enforced one.
_Avoid_: reserve price, minimum bid, bidfloor (that's the OpenRTB field)

**Account**:
A publisher, or part of one, that an Operator's Server or Edge serves under its own config. The `default` Account holds the config every other Account starts from.
_Avoid_: publisher (as a config term), tenant, customer

**Lock**:
A limit that one layer of config puts on a key, which every later layer must respect. A Lock can narrow the allowed values or fix a single one, and later layers can only tighten it.
_Avoid_: permission, read-only flag, allowlist

**Auction Context**:
Everything Core knows about one auction that isn't OpenRTB: what it was asked to do, its config, bidder params, aliases, timings, outcomes and module state, and Prebid's facts about each bid. Each Kind sees only its own read-only view of it.
_Avoid_: request context, ext.prebid (that's its wire form), metadata

**Activity**:
Something Core checks for permission before a module or caller may do it, from a closed list that is the same in every Environment, e.g. fetching bids, syncing users or transmitting EIDs.
_Avoid_: permission, purpose (that's TCF's), activity control (for the Activity itself)

**Privacy Signal**:
What a user, device or regulation says about privacy for one request: TCF, a GPP US section, USP, COPPA, LMT or Google Consent Mode. A signal can deny an Activity, and no Activity Rule can undo that.
_Avoid_: consent (only some signals are consent), regulation, policy

**Activity Rule**:
An Operator's own rule that allows or denies an Activity under a condition, such as a Kind, a module or a country.
_Avoid_: activity control, privacy rule, permission

**Known Difference**:
A written, intended departure of Prebid Unified's behavior from a Host's, pinned in the parity harness.
_Avoid_: deviation, incompatibility, bug (a Known Difference is deliberate)

## Flagged ambiguities

- "Module" means a build unit in Prebid.js (`modules/*.js`) and a hook-based plugin in PBS; both cover Core and Vendor code. Say **Vendor Module** or name the Core part; don't say bare "module".

- In Trusted Server, "adapter" means a platform crate (Fastly, Cloudflare, Spin), not a bidder **Adapter**. Say "platform adapter" for those.
