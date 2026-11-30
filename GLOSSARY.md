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
The code Prebid.org owns and every deployment includes, such as the auction and the OpenRTB request pipeline.
_Avoid_: framework, base

**Vendor**:
A company that integrates with Prebid by owning Vendor Modules, e.g. an SSP, an identity provider or a data provider.
_Avoid_: partner (vague), contributor, bidder (for the company as a whole)

**Vendor Module**:
Code a Vendor owns that an Operator opts into, usually because the Operator has a business relationship with that Vendor. Its kinds are Adapter, RTD Module, ID Module and Analytics Module.
_Avoid_: contribution, integration, plugin

**Adapter**:
The Vendor Module that translates between an auction and one bidder's API: validating params, building outgoing requests, interpreting bid responses.
_Avoid_: bidder (that's the demand partner itself), integration, connector

## Flagged ambiguities

- "Module" means a build unit in Prebid.js (`modules/*.js`) and a hook-based plugin in PBS; both cover Core and Vendor code. Say **Vendor Module** or name the Core part; don't say bare "module".

- In Trusted Server, "adapter" means a platform crate (Fastly, Cloudflare, Spin), not a bidder **Adapter**. Say "platform adapter" for those.
