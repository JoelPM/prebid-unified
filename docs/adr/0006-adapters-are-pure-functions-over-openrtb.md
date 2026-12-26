# Adapters are pure functions over OpenRTB, chosen per Part

An **Adapter** is code plus the Adapter section of its **Manifest**. The code is two pure functions over OpenRTB. `buildRequests` gets the redacted BidRequest with only this bidder's imps, each imp's params already extracted, schema-validated and typed, and returns any number of request descriptors. `interpretResponse` gets one 200 response, already parsed and normalized, and returns OpenRTB bids with optional media type, `meta`, seat and Browser fields. The code never fetches, never touches a Capability, never mutates its input, keeps no state between auctions, and **never sees which Environment it runs in**. What differs per Environment is decided in the Manifest: each **Part** may name different code, and any field of the Adapter section may be set per Part. See [What is the Adapter contract?](https://github.com/JoelPM/prebid-unified/issues/16).

The decision rests on a throwaway prototype ([`prototype/adapter-contract`](https://github.com/JoelPM/prebid-unified/tree/prototype/adapter-contract/prototype/adapter-contract)). It ported six real Adapters (OpenX, Smaato, Kargo, Index, Magnite, PubMatic) against a stub of the contract. On their own PBS-Go fixtures, 130 in all, they produced 109 matches and 21 written Known Differences, with 0 failures.

## Considered Options

- **Pass the Environment in the context.** This is simpler for Vendors whose integrations differ: IX prices in cents in the Browser and in dollars on the Server; Magnite's Browser part speaks GET "fastlane" while its Server part speaks OpenRTB. But the same fixture would then give different output per Environment, and a Handoff that moves an Adapter would change what the bidder sees. Choosing code per Part keeps each file Environment-blind. Three of the six Adapters needed two files; the other three needed one file plus static Part data.
- **Let the Adapter fetch through a Capability.** Rejected: Core's scheduler owns consent enforcement, fetch-origin checks, timeouts and Platform fan-out limits, and request descriptors keep Adapters testable from fixtures.
- **User syncs as data only, everywhere.** Server `/cookie_sync` has no auction behind it, so its syncs must be Manifest data, and all six Adapters fit. In Browser only 2½ of 6 fit, because the others need params, their own stored values or response data.

## Consequences

- **Core does what every Adapter used to do:**
  - Skip imps whose media types the Part doesn't declare.
  - Pull params out of `imp.ext` and strip `ext.prebid`/`ext.bidder`.
  - Validate params against the JSON Schema; an optional `checkParams` hook handles cross-field rules.
  - Convert floors to the Manifest's `floorCurrency`, and strip per-size and per-format floors unless it declares `granularFloors` ([ADR 0015](0015-floors-are-resolved-once-and-enforced-by-format.md)).
  - Handle 204 and non-200 statuses (`handlesStatus` opts out).
  - Parse and normalize responses.
  - Derive the media type from `mtype` and then from the imp.
  - Derive video duration and category.
  - Drop non-OpenRTB members from output bids.
  - Drop bids on imps the bidder wasn't sent.
  - In Browser, convert ad units to OpenRTB before any Adapter runs. (Superseded in part by [ADR 0008](0008-a-page-is-an-in-process-external-client.md): native pages send imps, so only the `pbjs` facade converts.)
- **Errors are values,** `{ kind, message, impId? }`, each recorded as an outcome. Parity compares an error's kind and imp, not its text.
- **Core facts come back explicitly.** Core supplies a clock, random IDs and Operator config, scoped to the keys the Part declares, so secrets never reach a Browser Part. The facts that stripping `ext.prebid` hides (ad unit code, calling channel, multibid limit, bidder code or alias, allowed alternate bidder codes, request-level params, Browser page and history counters) come back as Core-supplied input. Their final shape belongs with Core's non-OpenRTB data.
- **Params have three scopes:**
  - **Per imp:** beside the imp, as `{ imp, params }`.
  - **Per request:** with their own Manifest schema.
  - **At response time:** `interpretResponse` gets the imps its request covered.

  A passthrough Adapter puts params back into the body itself.
- **Device Storage is declared, never touched.** A Part lists its cookie and localStorage keys. Core reads only those, under `deviceAccess`, and applies writes to declared keys only.
- **Events are pure too.** `onEvent` returns beacon requests for Core to send as Deferred Work.
- **User syncs:**
  - **Server and Edge:** answer `/cookie_sync` from Manifest templates only (consent macros, `{{redirect}}`, `{{config.*}}`).
  - **Browser:** a Part may add a `userSyncs` hook that is pure and gets params, its declared storage and consent.
- **No PAAPI output** in this version. Adding it later is additive.
- **Left to other decisions:** floors per size or per format (settled in [ADR 0015](0015-floors-are-resolved-once-and-enforced-by-format.md)), whether renderers belong to Adapters or to Video Provider / Rendering, the list of Public API events, and fetch counts per auction.
