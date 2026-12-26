# Privacy is a set of gates, and any gate can deny

Core checks a closed list of twelve **Activities**, the same in every Environment. An Activity is allowed only if every gate allows it. One gate is the **Privacy Signals** (TCF, GPP US sections, USP, COPPA, LMT and, optionally, Google Consent Mode). The other is the Operator's **Activity Rules**. In a Handoff, or for an External Client's request, the caller's privacy config is one more gate. An allow in one gate never undoes a denial in another, so a caller can only make enforcement stricter, and nothing has to compare two policies to prove it. See [Which activities does Core enforce, and when is a privacy override stricter?](https://github.com/JoelPM/prebid-unified/issues/27) and the [Host survey](https://github.com/JoelPM/prebid-unified/issues/24).

| Activity | TCF | US opt-out | COPPA | LMT |
|---|---|---|---|---|
| `fetchBids` | Purpose 2 | | | |
| `syncUser` | Purpose 1 | denied | denied | |
| `accessDevice` | Purpose 1 | | denied | |
| `accessRequestCredentials` (Browser) | Purpose 1 | | | |
| `loadExternalScript` (Browser) | | | | |
| `enrichEids` | Purpose 1 | denied | denied | |
| `enrichUfpd` | Purpose 4 | denied | denied | |
| `transmitEids` | any of Purposes 2–10, or Purpose 4 only if the Operator says so | denied | denied | denied |
| `transmitUfpd` | Purpose 4 | denied | denied | denied |
| `transmitPreciseGeo` | Special Feature 1 | denied | denied | denied |
| `transmitTid` | | | | |
| `reportAnalytics` | Purpose 7 | | | |

An empty cell means the signal doesn't affect that Activity.

## Considered Options

- **One ranked rule list**, as in Prebid.js, where a publisher's `allow: true` outranks a TCF or GPP denial. It is flexible, but a broad allow rule can silently switch off consent enforcement. Here an exception is written in that signal's own config (e.g. a TCF vendor exception), where it reads as a legal choice.
- **Compare a caller's override with the receiver's config and drop it if looser** (ADR 0009 as first written). Rule order, conditions and exceptions interact, so "looser" has no simple test.
- **Send privacy across a Handoff as per-bidder patches.** A patched `user.eids` replaces the whole array and discards EIDs the receiver added. Rules also cover data the receiver adds later.
- **JS function conditions**, as in Prebid.js. They can't cross a Handoff or be checked before deploy.

## Consequences

**Signals**
- **One consent record.** Entrypoint normalizes GPP and the older fields into one record. GPP section 2 wins over `regs.gdpr`/`user.consent`, and section 6 over `us_privacy`. A conflict is recorded as a warning. Bidders still get the original fields unchanged.
- **TCF** is enforced as PBS's `full`: GVL declarations plus publisher restrictions, using the Manifest's GVL ID. It falls to `basic` when the vendor list is unavailable or for vendors the Operator names. Core features, SharedID included, have no GVL ID, so they need purpose consent but no vendor consent.
- **US opt-outs** are enforced by default, and the bidder is still called. A USP opt-out denies all six marked Activities. For GPP sections, the MSPA tests decide which of the six are denied. State sections are a data table normalized to US National. GPC without a GPP section is only a rule condition.
- **Google Consent Mode** is optional Core, collected in Browser. OpenRTB has no field for it, so its denials cross a Handoff as deny rules.
- **Unknown or missing consent.** The Operator must set a default GDPR scope, and a known country overrides it. In scope without a valid consent string means no consent. A missing or late CMP doesn't cancel the auction.

**Activity Rules**
- Rules are data: a condition and a required `allow`. They run in order and the first match wins. Conditions cover Kind, module code, GPP SID, geo, GPC, storage key, sync type and recipient.
- The `pbjs` facade can't translate a function condition. It turns a function-based deny into an unconditional deny, drops a function-based allow, and warns about both.
- **TIDs are sent by default.** The `pbjs` facade keeps Prebid.js's default and denies `transmitTid` unless the page sets `enableTIDs`.

**Redaction**
- Each `transmit*` Activity has one redaction, whichever gate denied it. A `transmitPreciseGeo` denial rounds geo and masks the IP, including under COPPA, where PBS-Go removes geo.

**Per Kind**

| Kind | When denied |
|---|---|
| Adapter | `fetchBids`: not called, with a privacy `seatnonbid` code. `transmit*`: its request is redacted. `syncUser`: no sync |
| ID Module | `enrichEids`: doesn't run |
| RTD Module, Stage Module | still runs, on a view redacted by `transmit*`; its changes to user data or EIDs are dropped under `enrichUfpd` / `enrichEids` |
| Analytics Module | `reportAnalytics`: gets no events. `transmit*`: its events are redacted |
| Video Provider, Ad Server Module | gets a view redacted by `transmit*` |
| any | `accessDevice`: declared storage keys read as empty and writes are dropped |

**Callers**
- **Privacy keys** are marked as such in their config schema: Activity Rules, each signal's enforcement settings, the default GDPR scope and storage permission.
- **The caller's gate.** Within a Deployment the caller sends only its Config Override, and the receiver builds the gate by applying it over its own config. A Delegate gets the caller's full effective privacy config, which is a gate by itself. A looser value has no effect and isn't reported in `configrejected`; the outcome names the gate that denied.
- **Page code may loosen** any key that isn't locked, but only for work Browser does. To loosen enforcement on Server or Edge, the Operator changes the Deployment or the Account.
- **External Clients only tighten**, unless the Deployment or Account opens a key to them. PBS's `nosale` works only where it has been opened. An opened key never applies to a Handoff.
- **Stripping.** The caller still removes from the base request anything that no bidder or module on the Work List may see.
- **Sharing enrichment.** A receiver returns a module's enrichment only if the module was on the caller's Work List and `transmitEids`, `transmitUfpd` and `transmitPreciseGeo` allow it with the caller as recipient. Signals are checked on purpose consent, since a caller has no GVL ID. EIDs restricted to certain bidders keep that restriction. The caller applies its own gates before using or storing any of it.

**Timing and syncs**
- An auction uses the consent, geo and rules captured at entrypoint, so an RTD Module can't change which rules apply. Syncs, storage writes, analytics and render beacons after the auction use current consent.
- `/cookie_sync` and `/setuid` use the same gates. `/setuid` needs Purpose 1 for both the Operator's own GVL ID, if it has one, and the bidder's.

**Not Activities**
- Filtering bids (Prebid.js's accept-bid activity) belongs to Stage Modules and Core features. DSA checks are a separate optional Core feature that rejects bids at processed_bidder_response.
