# Research #24: How each Host enforces TCF, GPP, USP, COPPA and activity controls

Question ([#24](https://github.com/JoelPM/prebid-unified/issues/24)): how do Prebid.js, PBS-Go and PBS-Java enforce TCF, GPP, USP and activity controls? Where in the pipeline does each check run, and what does it gate: bidder fetches, user IDs/eids, Device Storage, analytics, user syncs, precise geo, UFPD and TID? Where do the three Hosts disagree?

This note records facts only. It makes no design recommendation.

## Sources

All facts come from the read-only reference clones at these commits:

| Host | Clone | Commit |
|---|---|---|
| Prebid.js | `Prebid.js/` (v11.55.0-pre) | `c5304743b`, 2026-11-30 |
| PBS-Go | `prebid-server/` (go-gdpr v1.12.0, go-gpp v0.2.0) | `0f7916bfd`, 2026-11-19 |
| PBS-Java | `prebid-server-java/` | `59b06c91c`, 2026-11-30 |

Citation prefixes:

- **PJ/** = `Prebid.js/`
- **GO/** = `prebid-server/`
- **JV/** = `prebid-server-java/src/main/java/org/prebid/server/`
- **JVR/** = `prebid-server-java/src/main/resources/`

Line numbers are from those commits. Where a claim comes from reading code rather than from a test or run, it says so.

---

## 1. Prebid.js (Browser)

### 1.1 Activity controls framework

**Activities** (PJ/src/activities/activities.ts:11-67):

- accessDevice
- syncUser
- enrichUfpd
- enrichEids
- fetchBids
- reportAnalytics
- transmitEids
- transmitUfpd
- transmitPreciseGeo
- transmitTid
- loadExternalScript
- accessRequestCredentials
- acceptBid

**Component types** (PJ/src/activities/modules.ts:1-5): `prebid`, `bidder`, `userId`, `rtd`, `analytics`.

**Params passed to every rule** (PJ/src/activities/params.ts):

- `componentType`, `componentName`, `component`, and `adapterCode` (lines 14-24, 145-152).
- Extra params per activity:
  - accessDevice: `storageType`, `storageKey`, `write`.
  - syncUser: `syncType`, `syncUrl`.
  - fetchBids: `configName`, `bid`, `adUnit`, `ortb2`, `isS2S`.
- The TCF and GPP consent modules hook `buildActivityParams` to add `gdprConsent` and `gppConsent` (PJ/libraries/consentManagement/cmUtils.ts:188-200).
- There is no `uspConsent` param.

**How rules are combined** (PJ/src/activities/rules.ts):

- Rules register through `registerActivityControl(activity, name, rule, priority=10)`. A lower number means a higher priority (lines 72-81).
- `isActivityAllowed` (lines 89-106) works like this:
  - Any `allow:false` denies immediately.
  - An `allow:true` stops evaluation before the next lower-priority level.
  - If no rule answers, the activity is **allowed**.
  - A rule that throws counts as a deny (lines 27-32).

**Publisher config `allowActivities`** comes from a separate module (PJ/modules/allowActivities.js, .d.ts:4-43). Shape:

```
allowActivities: { <activity>: { default?: bool, rules?: [{ condition?(params)=>bool, allow?: bool, priority?: number }] } }
```

- `priority` defaults to 1, which beats module rules at 10.
- A rule with no `allow` denies.
- `default:false` registers a deny at priority +Infinity (allowActivities.js:48-61).
- Params starting with `_` are hidden from `condition` (allowActivities.js:27-30).

**Built-in rules that deny with no CMP present:**

| Rule | Effect | Source |
|---|---|---|
| `bidderSettings.*.storageAllowed` | bidders are denied `accessDevice` unless they opt in | PJ/src/storageManager.ts:339-358 |
| `enableTIDs` | `transmitTid` is denied by default | PJ/src/activities/redactor.ts:224-229 |
| `deviceAccess:false` | denies device access | PJ/src/storageManager.ts:325-337 |
| `storageControl` module | denies storage keys a component has not disclosed (default `strict`) | PJ/modules/storageControl.ts:24-27, 118-157 |
| `gcmControl` | Google Consent Mode | PJ/modules/gcmControl.ts:41-46, 119-135 |

### 1.2 Where each activity is checked

| Activity | Check point | Effect |
|---|---|---|
| accessDevice (Device Storage) | every StorageManager read, write or availability check | storage call refused (PJ/src/storageManager.ts:60-85) |
| syncUser | `userSync.registerSync` | sync not queued (PJ/src/userSync.ts:441-460) |
| fetchBids | `adapterManager.makeBidRequests`, per adUnit bid, and per s2sConfig as `prebid.pbsBidAdapter` | bid dropped (PJ/src/adapterManager.ts:611-628, 663-665) |
| transmitUfpd | redactor, per bidder and per s2sConfig | removes `user.data`, `user.ext.data`, `yob`, `gender`, `keywords`, `kwarray`, `user.id`, `buyeruid`, `customdata`, `device.ifa` (PJ/src/activities/redactor.ts:12-22; applied at PJ/src/adapterManager.ts:587-608) |
| transmitEids | redactor | removes `user.eids`, `user.ext.eids`, bid `userId` and `userIdAsEids` (redactor.ts:23, 128-141) |
| transmitPreciseGeo | redactor | rounds `user.geo`/`device.geo` lat/lon to 2 decimals and scrubs `device.ip`/`ipv6` (redactor.ts:24-26, 155-178) |
| transmitTid | redactor and a bidderFactory proxy | removes `source.tid`, `source.ext.tidSource`, `ortb2Imp.ext.tid` (redactor.ts:179-183; PJ/src/adapters/bidderFactory.ts:213-220) |
| reportAnalytics | `enableAnalytics`; re-evaluated on every consent change | adapter not enabled, or disabled (PJ/src/adapterManager.ts:532-534, 999-1043) |
| enrichEids | userId submodule filter and each ID getter | ID submodule skipped (PJ/modules/userId/index.ts:271-276, 868-878) |
| enrichUfpd / enrichEids (RTD) | `guardOrtb2Fragments` wraps each RTD submodule | writes blocked (PJ/modules/rtdModule/index.ts:233-245; PJ/libraries/objectGuard/ortbGuard.js:12-36) |
| loadExternalScript | `loadExternalScript` | script not loaded (PJ/src/adloader.ts:8-14) |
| accessRequestCredentials | ajax | `credentials:'include'` downgraded (PJ/src/ajax.ts:169-177) |
| acceptBid | auction | bid rejected (PJ/src/auction.ts:540-551) |

The redaction runs again in the PBS request builder (PJ/modules/prebidServerBidAdapter/ortbConverter.js:274-291).

### 1.3 TCF

**Collection: `consentManagementTcf`.** Config lives at `consentManagement.gdpr`.

- `cmpApi`: `iab` or `static`.
- `timeout`: default 10000 ms.
- `actionTimeout` and `waitForCmp`.
- `defaultGdprScope`: default false.

Sources: PJ/modules/consentManagementTcf.ts:43-50, 170-181; PJ/libraries/consentManagement/cmUtils.ts:79-136, 179, 248-255.

The module calls `__tcfapi` `addEventListener`. Consent is final when `gdprApplies===false` or the event is `tcloaded`/`useractioncomplete` (consentManagementTcf.ts:74).

**Enforcement: `tcfControl` (formerly gdprEnforcement).** Config is `consentManagement.gdpr.rules`:

```
[{ purpose, enforcePurpose, enforceVendor, vendorExceptions, softVendorExceptions, eidsRequireP4Consent, deferS2Sbidders }]
```

Related keys:

- `consentManagement.gdpr.defaultLegalBasis`
- `consentManagement.strictStorageEnforcement`
- top-level `gvlMapping`, `acpMapping` and `gvlLegalBasisMapping`

Sources: PJ/modules/tcfControl.ts:137-176, 402-463.

**Defaults.** The purposes are `storage`=P1, `basicAds`=P2, `personalizedAds`=P4, `measurement`=P7 and `transmitPreciseGeo`=SF1. Each defaults to `enforcePurpose:true, enforceVendor:true`. A purpose left out of `rules` gets its default, so all five are enforced by default (tcfControl.ts:63-116, 472-480).

**Purpose to activity mapping** (tcfControl.ts:336-377, 483-507):

| Purpose | Activities |
|---|---|
| P1 | accessDevice, syncUser, enrichEids, accessRequestCredentials |
| P2 | fetchBids |
| P4 | transmitUfpd, enrichUfpd |
| P7 | reportAnalytics |
| SF1 | transmitPreciseGeo |
| any of P2-P10 (or P4 only, if `eidsRequireP4Consent`) | transmitEids |

**Legal basis.**

- The vendor's GVL declaration comes from `gvlLegalBasisMapping`, then build-time `GVL_PURPOSES`, then `defaultLegalBasis`.
- Publisher restrictions are applied.
- Vendorless (core) components use publisher consent or LI.

Source: PJ/libraries/consentManagement/consentUtils.ts:14-107.

**GVL ID lookup.** The order is `gvlMapping`, then `VENDORLESS` for `prebid` components, then the `GDPR_GVLIDS` registry (tcfControl.ts:199-218; PJ/src/consentHandler.ts:322-377).

**Core and PBS exemptions.**

- `accessDevice` is not enforced for `prebid` components unless `strictStorageEnforcement` is set.
- `fetchBids` and `transmitEids` skip `prebid` components, i.e. the PBS adapter (tcfControl.ts:324-342).

**When enforcement applies.** TCF is enforced when `gdprApplies` is true. It is also enforced, as no consent, when consent data is null and the TCF handler is enabled (tcfControl.ts:249-259).

**GPP section 2 is ignored.** Prebid.js never reads the GPP `tcfeuv2` section for enforcement. A grep for `tcfeuv2` finds only tests.

### 1.4 GPP / MSPA

**Collection: `consentManagementGpp`.**

- Config lives at `consentManagement.gpp`, with a 10000 ms timeout.
- It uses `__gpp` v1.1 and accepts `signalStatus==='ready'` (PJ/modules/consentManagementGpp.ts:48-55, 106-124, 243-257).

**Enforcement: `gppControl_usnat` and `gppControl_usstates`.**

- `gppControl_usnat` covers SID 7 (PJ/modules/gppControl_usnat.ts:11-16).
- `gppControl_usstates` covers SIDs 8 usca, 9 usva, 10 usco, 11 usut and 12 usct, normalized to usnat. Config: `consentManagement.gpp.mspa.{sids, sections[sid].{name, normalizeAs}}` (PJ/modules/gppControl_usstates.ts:89-145, 178-215).
- Both register `mspaRule`s (PJ/libraries/mspa/activityControls.ts:129-179).

**How `mspaRule` decides.**

- It acts only if the SID is in `applicableSections`.
- It denies if the section is missing or its Version is not 1 or 2.
- Default rules per activity:

| Activities | Test |
|---|---|
| syncUser, enrichEids, transmitEids, enrichUfpd | `isConsentDenied` |
| transmitUfpd | `isTransmitUfpdConsentDenied` |
| transmitPreciseGeo | `isTransmitGeoConsentDenied` |

- **fetchBids, accessDevice and reportAnalytics are not restricted by default.** `consentManagement.gpp.mspa.restrictActivities` adds more activities (activityControls.ts:14-22, 138-164).

### 1.5 USP / CCPA

**Collection: `consentManagementUsp`.**

- Config lives at `consentManagement.usp`, with a **50 ms** timeout.
- It calls `__uspapi getUSPData` (PJ/modules/consentManagementUsp.ts:18-46, 85-144, 265-294).
- It always resumes the auction (lines 179-214).

**USP is pass-through only.** No activity rule uses it, and there is no `uspControl` module. It reaches bidders as `bidderRequest.uspConsent` and `regs.ext.us_privacy` (lines 308-318).

### 1.6 COPPA

- `config.coppa` sets `regs.coppa` (PJ/src/fpd/enrichment.ts:165-174).
- It is also passed to `getUserSyncs` (PJ/src/adapters/bidderFactory.ts:627-633) and to RTD.
- **No activity rule gates on COPPA.**
- The same enrichment step sets `regs.ext.gpc` from `navigator.globalPrivacyControl` (enrichment.ts:167).

### 1.7 Signals passed on

**ORTB fields written:**

| Field | Source |
|---|---|
| `regs.ext.gdpr` and `user.ext.consent` | consentManagementTcf.ts:184-200 |
| `regs.gpp` and `regs.gpp_sid` | consentManagementGpp.ts:259-272 |
| `regs.ext.us_privacy` | consentManagementUsp |
| `regs.coppa` | src/fpd/enrichment.ts |

Normalization: PJ/src/fpd/normalize.js:9-13.

**PBS `cookie_sync` request** carries `gdpr`, `gdpr_consent`, `us_privacy`, `gpp` and `gpp_sid` (PJ/modules/prebidServerBidAdapter/index.ts:313-330).

### 1.8 When there is no CMP or no consent

**TCF or GPP CMP not found:**

- The auction is **canceled**: `requestBids` is rejected.
- The next auction looks for the CMP again.

Sources: cmUtils.ts:18-25, 110-119, 303-314; test PJ/test/spec/modules/consentManagement_spec.js:375-411. For GPP this is inferred from the shared code path.

**CMP present but times out:**

- The auction continues with provisional consent or null consent (cmUtils.ts:87-99).
- For TCF, null consent means `gdprApplies = defaultGdprScope`, which defaults to false.

**USP:** the auction never blocks.

---

## 2. PBS-Go (Server)

### 2.1 TCF

**Host config** (GO/config/config.go:270-471; defaults at 1192-1226, 1327-1350).

`gdpr` keys:

- `enabled` (default true)
- `host_vendor_id` (default 0)
- `default_value`: required, "0" or "1", with no default
- `timeouts_ms`
- `non_standard_publishers`
- `eea_countries`
- `live_gvl_refresh_interval_seconds`

`tcf2` keys:

- `enabled`
- `purpose1`..`purpose10`, each `{enforce_algo: full|basic, enforce_purpose, enforce_vendors, vendor_exceptions}`
- `special_feature1.{enforce, vendor_exceptions}`
- `purpose_one_treatment.{enabled, access_allowed}`

All purposes default to enforced with `full`.

**Account config** (GO/config/account.go:156-306): `gdpr.{enabled, channel_enabled.{amp,app,video,web,dooh}, basic_enforcement_vendors, purpose1..10, special_feature1, purpose_one_treatment, eea_countries}`.

The host/account merge is in GO/gdpr/aggregated_config.go:41-150:

- The account wins per field.
- `basic_enforcement_vendors` exists only at account level.

**Scope** (GO/gdpr/utils.go):

- `GetGDPR` lets `regs.gpp_sid` override `regs.gdpr`: SID 2 present means Yes, otherwise No (lines 15-27).
- An ambiguous signal falls back to `default_value`, overridden by `user.geo`/`device.geo` country against `eea_countries` (lines 56-80).
- `EnforceGDPR` = (Yes, or ambiguous with default Yes) AND channel enabled (lines 41-44).
- It is called from `processGDPR` (GO/endpoints/openrtb2/auction.go:2068-2089).

**Permissions** (GO/gdpr/impl.go, GO/gdpr/gdpr.go). The interface has three calls:

| Call | Purpose | Notes | Source |
|---|---|---|---|
| `HostCookiesAllowed` | P1 for `host_vendor_id` | always true if `host_vendor_id==0` | impl.go:37-43, impl.go:229-237 |
| `BidderSyncAllowed` | P1 for the bidder's GVL ID | | impl.go:46-59 |
| `AuctionActivitiesAllowed` | returns the three flags below | | impl.go:62-92 |

`AuctionActivitiesAllowed` returns:

- `AllowBidRequest`, from P2 (impl.go:174-182)
- `PassGeo`, from SF1 (impl.go:186-197)
- `PassID`, true if **any of P2-P10** has a legal basis (impl.go:203-218)

Other behavior:

- **Missing or malformed consent** gives defaults: bid request only if P2 is not enforced, geo only if SF1 is not enforced, and IDs never (impl.go:98-108).
- **Purpose One Treatment** (impl.go:159-161).
- **Algorithms:** `full` (GO/gdpr/full_enforcement.go:24-102) applies GVL declarations and publisher restrictions. `basic` (GO/gdpr/basic_enforcement.go:18-43) ignores both. Account `basic_enforcement_vendors` downgrades full to basic for every purpose except P1 (GO/gdpr/purpose_enforcer.go:45-111).

**What each purpose gates:**

| Purpose | Gates | Notes |
|---|---|---|
| P1 | user syncs only | not checked in the auction |
| P2 | whether the bidder is called | |
| P2-P10 (any) | IDs | no P4-specific gate |
| SF1 | geo and IP | |
| P7 | nothing | no P7 check in core: analytics are gated only by activities (see 2.2) |

### 2.2 Activity controls

**Activities** (GO/privacy/activity.go:7-39):

- syncUser
- fetchBids
- enrichUfpd
- reportAnalytics
- transmitUfpd
- transmitPreciseGeo
- transmitUniqueRequestIds
- transmitTid

**There is no `transmitEids`.**

**Config** lives at account `privacy.allowactivities` (GO/config/activity.go:3-27):

```
{<activity>: {default, rules:[{condition:{componentName[], componentType[]}, allow}]}}
```

- Component types: `bidder`, `analytics`, `rtd`, `general` (GO/privacy/component.go:7-12).
- Rules are evaluated in order. The first matching rule wins; otherwise `default` applies, or true if unset. With no config, everything is allowed (GO/privacy/activitycontrol.go:16, 45-125).
- A `gppSID` rule matcher exists (GO/privacy/rule_condition.go:59-84) but is **not wired from config**: `ActivityCondition` has no `gppSid` field and `cfgToRules` never sets it.
- There is no `geo` condition, no `gpc` condition and no privacy-module (`privacyreg`) support.

**Where each activity is checked:**

| Activity | Check point | Effect |
|---|---|---|
| syncUser | `/cookie_sync` chooser (GO/usersync/chooser.go:192-195) and `/setuid` (GO/endpoints/setuid.go:96-120) | bidder blocked; setuid returns 451 |
| fetchBids | `isBidderBlockedByPrivacy` (GO/exchange/utils.go:350-356) | bidder dropped |
| transmitUfpd | bidder (utils.go:374-379), analytics (GO/analytics/build/build.go:146-158), modules (GO/hooks/hookexecution/execution.go:331-374) | `ScrubUserFPD` |
| transmitPreciseGeo | bidder (utils.go:395-397), analytics, modules | `ScrubGeoAndDeviceIP` |
| transmitTid | utils.go:411-414 | `ScrubTID` |
| reportAnalytics | GO/analytics/build/build.go:123-143; GO/endpoints/events/event.go:120-125 | module not called |
| enrichUfpd, transmitUniqueRequestIds | parsed (activitycontrol.go:55, 59) | **no non-test call site** |

### 2.3 GPP

- **Parsing:** `regs.gpp` is parsed with `github.com/prebid/go-gpp` at auction validation (GO/endpoints/openrtb2/auction.go:866-875), in GO/exchange/utils.go:107-114, and at cookie_sync and setuid.
- **Sections used by core:** only SID 2 (TCF EU v2) and SID 6 (USP v1). There is **no US National, state or MSPA enforcement**.

**GPP to legacy mapping:**

- `gpp_sid` decides the GDPR signal. A conflicting `regs.gdpr` gives a warning and is ignored (GO/gdpr/utils.go:15-21; auction.go:1357-1370).
- The GPP TCF section is preferred over `user.consent` (utils.go:30-38).
- GPP USPv1 is preferred over `regs.us_privacy` when SID 6 is present (GO/privacy/ccpa/policy.go:37-42, 88-109).

**Per-bidder downgrade.** Unless bidder-info sets `openrtb.gpp-supported`, PBS-Go fills `regs.gdpr`, `user.consent` and `regs.us_privacy` from GPP after scrubbing (GO/exchange/utils.go:210-214, 424-432, 1084-1133).

**User syncs:**

- `syncer.skipwhen.gpp_sid` and `skipwhen.gdpr` block a bidder's sync (GO/usersync/chooser.go:205-215).
- `gpp` and `gpp_sid` are passed to sync-URL macros (GO/macros/macros.go:39-40).

**AMP** reads no `gpp` or `gpp_sid` query params (GO/amp/parse.go:156-200).

### 2.4 USP / CCPA

- **Policy:** `regs.us_privacy`, or GPP USPv1, plus `ext.prebid.nosale`. Opt-out means character 2 is `Y` (GO/privacy/ccpa/parsedpolicy.go:65-140).
- **Enabled resolution:** account `ccpa.channel_enabled.<channel>`, then account `ccpa.enabled`, then host `ccpa.enforce`, which **defaults to false** (GO/exchange/utils.go:434-439; config.go:1225).
- **On opt-out,** for bidders not in `nosale`, `ScrubDeviceIDsIPsUserDemoExt(..., "eids")` removes device IDs, masks the IP, removes `user.id`, `buyeruid`, `yob`, `gender` and `user.ext.eids`, and rounds geo (utils.go:385-388, 401-403). The bidder is still called.
- **Invalid strings** give a warning and are ignored (auction.go:903-922).

**User syncs.** `/cookie_sync` reads `us_privacy` only when host `ccpa.enforce` is set. `CCPAAllowsBidderSync` is defined (GO/endpoints/cookie_sync.go:700-703) but **never called** by the chooser (GO/usersync/chooser.go:163-218). So CCPA does not block user syncs. `/setuid` has no CCPA check.

### 2.5 COPPA, LMT and the scrubbers

**COPPA.** `regs.coppa==1` triggers `ScrubDeviceIDsIPsUserDemoExt` with **full geo removal** (`Geo{}`) (GO/exchange/utils.go:126, 407-409; GO/privacy/scrubber.go:101-109). The bidder is not blocked.

**LMT.** `device.lmt==1` with `lmt.enforce` (default true) gets the same treatment as COPPA, except geo is rounded instead of removed (GO/privacy/lmt/policy.go:17-33).

**iOS ATT.** `device.ext.atts` sets `lmt` (GO/privacy/lmt/ios.go:17-67).

**Scrubbers** (GO/privacy/scrubber.go):

| Scrubber | Used for | Removes or masks |
|---|---|---|
| `ScrubUserFPD` (131-136) | transmitUfpd denied | device IDs; `user.data`, `id`, `buyeruid`, `yob`, `gender`, `keywords`, `kwarray`; `user.ext.data`; `user.eids` |
| `ScrubGdprID` (138-142) | TCF `PassID=false` | device IDs; `buyeruid`, `id`, `yob`, `gender`; `user.ext.eids` |
| `ScrubDeviceIDsIPsUserDemoExt` (118-129) | CCPA, LMT, COPPA | device IDs; IP mask (`anon_keep_bits`, default v4 24 / v6 56); demographics; `user.ext.<field>`; geo |
| `ScrubGeoAndDeviceIP` (144-147) | transmitPreciseGeo, TCF `PassGeo=false` | IP mask; geo rounded to 2 decimals |

`ScrubGdprID` and the CCPA/LMT/COPPA scrubber delete only `user.ext.eids` (scrubber.go:53-67). The auction endpoints have already moved eids to `user.eids` with `ConvertUpTo26` (auction.go:545; GO/openrtb_ext/convert_up.go:148-160). Reading the code suggests ORTB 2.6 `user.eids` survives TCF, CCPA, LMT and COPPA scrubbing. **This was not verified by a test.**

### 2.6 Pipeline order

**Auction** (GO/exchange/utils.go:59-268):

1. Parse and validate the request. This step converts to ORTB 2.6, applies iOS ATT, and validates GPP, regs and CCPA.
2. `processGDPR`.
3. `HoldAuction`, which runs `cleanOpenRTBRequests`. For each bidder it then does these steps in order:
   1. eidpermissions filter
   2. buyeruid from the uids cookie
   3. `AuctionActivitiesAllowed`
   4. `fetchBids` activity, then P2
   5. FPD
   6. `applyPrivacy`: UFPD/ID, then geo, then LMT/COPPA, then TID
   7. GPP legacy downgrade
4. Analytics run deferred, with the account's activity control.

**User syncs** (GO/endpoints/cookie_sync.go, GO/endpoints/setuid.go:40-191):

- `/cookie_sync` checks, in order: opt-out cookie, host P1 (blocks all bidders), then per bidder `syncUser`, bidder P1, `skipwhen`.
- `/setuid` is the only writer of the uids cookie (setuid.go:178). It checks opt-out, then `syncUser` (451), then **host-vendor P1 only** (setuid.go:406-428).
- Neither endpoint checks the channel or account `gdpr.enabled`. Only host `gdpr.enabled` applies.

---

## 3. PBS-Java (Server)

### 3.1 TCF

**Host config** (JVR/application.yaml:207-275; model JV/settings/model/GdprConfig.java):

`gdpr` keys:

- `enabled`
- `default-value`: required, with no default
- `host-vendor-id`
- `eea-countries`
- `consent-string-means-in-scope`
- `strict-disclosed-vendors-treatment` (default true)
- `vendorlist.v2|v3|live.*`
- `purposes.p1..p10.{enforce-purpose: no|basic|full (default full), enforce-vendors (default true), vendor-exceptions}`
- `special-features.sf1|sf2.{enforce, vendor-exceptions}`
- `purpose-one-treatment-interpretation: ignore|no_access_allowed|access_allowed`

Other host keys: `ccpa.enforce` (default **true**) and `lmt.enforce` (default true).

**Account config.** It lives at account `privacy.gdpr` (JV/settings/model/AccountGdprConfig.java) and has the same purposes and special features plus:

- `enabled`
- `channel_enabled.{web|pbjs, amp, app, video, dooh}`
- `basic_enforcement_vendors`
- `eea_countries`
- `purposes.p4.eid.{activity_transition, require_consent, exceptions}` (JV/settings/model/PurposeEid.java)

An account `pN` replaces the host `pN` as a whole, not per field (JV/privacy/gdpr/Tcf2Service.java:355-423).

**Scope** (JV/privacy/gdpr/TcfDefinerService.java). The order of precedence:

1. Account or channel `enabled`, else host `enabled` (lines 177-191).
2. `consent-string-means-in-scope`.
3. Request `gdpr` value of 0 or 1.
4. Geo country against the EEA list.
5. `default-value` (lines 193-274).

**IP masking before scope.** If the consent is valid v2 and SF1 is not opted in, the IP is masked before scope is decided and for every bidder, whether or not the request is in scope (lines 233-250; JV/auction/requestfactory/Ortb2RequestFactory.java:661-690).

**Enforcement** (Tcf2Service.java:77-146):

- **Starting point:** every vendor starts at `restrictAll`. The flags are `blockBidderRequest`, `blockAnalyticsReport`, `blockPixelSync`, `removeUserFpd`, `removeUserIds`, `maskGeo`, `maskDeviceIp` and `maskDeviceInfo` (JV/privacy/gdpr/model/PrivacyEnforcementAction.java:13-46).
- **Strategies:**
  - `no` checks only vendor consent or LI (JV/privacy/gdpr/tcfstrategies/purpose/typestrategies/NoEnforcePurposeStrategy.java).
  - `basic` checks purpose consent and vendor consent, with LI allowed only for P2.
  - `full` applies the GVL and publisher restrictions, with no LI for P3-P6.
- **GVL fetch failure** downgrades full to basic (Tcf2Service.java:116-120).
- **"Natural" consent:** every purpose is also evaluated under full enforcement (JV/privacy/gdpr/tcfstrategies/purpose/PurposeStrategy.java:63-83).

**What each purpose unlocks:**

| Purpose | Clears | Gates |
|---|---|---|
| P1 | `blockPixelSync` | user syncs |
| P2 | `blockBidderRequest` | bidder call |
| P4 | `removeUserFpd`, `maskDeviceInfo`, `removeUserIds` | |
| P7 | `blockAnalyticsReport` | analytics, per reporter vendor ID |
| natural consent on any of P2-P10 | `removeUserIds` | |
| SF1 | `maskDeviceIp`, `maskGeo` | |

Sources: `Purpose0NStrategy.java` files; JV/privacy/gdpr/tcfstrategies/specialfeature/SpecialFeaturesOneStrategy.java.

SF2 has no strategy, so configuring it does nothing.

**P4 eid settings.** `p4.eid.require_consent` makes eids require P4. `p4.eid.exceptions` keeps the listed eid sources (Tcf2Service.java:301-339).

### 3.2 Activity controls

**Activities** (JV/activity/Activity.java:6-38):

- syncUser
- fetchBids
- enrichUfpd
- transmitUfpd
- **transmitEids**
- transmitPreciseGeo
- transmitTid
- reportAnalytics

There is no transmitUniqueRequestIds.

Component types: `bidder`, `analytics`, `rtd`, `general`.

**Config.** It lives at account `privacy.allowactivities.<activity>.{default, rules[]}`. A rule is one of two kinds:

- **Conditions rule:** `{condition:{component_type[], component_name[], gpp_sid[], geo["CC" | "CC.region"], gpc}, allow}`.
- **Privacy-modules rule:** `{privacyreg:["iab.usgeneral", "iab.uscustomlogic", "iab.*"]}`.

Sources: JV/settings/model/activity/rule/AccountActivityConditionsRuleConfig.java and AccountActivityPrivacyModulesRuleConfig.java.

There is also an optional host-level `activity-infrastructure` property. Account rules are evaluated before host rules (JV/activity/infrastructure/creator/ActivityInfrastructureCreator.java:124-156).

**Evaluation:**

- The first rule that does not abstain wins. The default is allow, a missing `allow` means true, and a missing `default` means true (JV/activity/infrastructure/ActivityController.java:26-41; ActivityInfrastructure.java:17; JV/activity/infrastructure/creator/rule/ConditionsRuleCreator.java:41-43).
- GPC comes from `regs.ext.gpc`, which is filled from the `Sec-GPC` header (JV/auction/ImplicitParametersExtractor.java:107-110).

**Transition fallback.** If `transmitEids` is unset, `transmitUfpd` is set, and `p4.eid.activity_transition` is true, then `transmitEids` uses the `transmitUfpd` rules (ActivityInfrastructureCreator.java:168-188). The code defaults this flag to false (line 183). prebid-server-java/docs/application-settings.md:76 says the default is true.

**Where each activity is checked:**

| Activity | Check point | Effect |
|---|---|---|
| fetchBids | JV/auction/ExchangeService.java:508-517 | bidder dropped |
| transmitUfpd | per bidder: JV/auction/privacy/enforcement/ActivityEnforcement.java:48-70 and mask/UserFpdActivityMask.java:17-27; per analytics adapter: JV/analytics/reporter/AnalyticsReporterDelegator.java:289-311; some modules | masks `user.id`, `buyeruid`, `yob`, `gender`, `keywords`, `kwarray`, `data`, `user.geo`, `user.ext.data` and device IDs |
| transmitEids | same places as transmitUfpd | removes `user.eids` |
| transmitPreciseGeo | same places as transmitUfpd | masks IP and coarsens `device.geo` (`user.geo` is not touched) |
| transmitTid | ExchangeService.java:857-871, 924-926, 1019-1034 (skipped if `ext.prebid.createtids`) | removes `source.tid` and `imp.ext.tid` |
| syncUser | JV/cookie/CookieSyncService.java:369-378; JV/handler/SetuidHandler.java:242-249 | bidder rejected; setuid returns 451 |
| reportAnalytics | AnalyticsReporterDelegator.java:176-224 (no check for video events) | reporter skipped |
| enrichUfpd | used only by USNatModule | **no `isAllowed` call site** |

### 3.3 GPP

**Parsing.** `GppContextCreator` keeps the raw TCF EU v2 and USP v1 sections (JV/auction/gpp/model/GppModelWrapper.java:12-49).

**Legacy mapping processors:**

- `TcfEuV2ContextProcessor` sets `gdpr` from `gpp_sid` (SID 2) when `gdpr` is null, and fills `user.consent` when it is null. A mismatch gives a warning (JV/auction/gpp/processor/tcfeuv2/TcfEuV2ContextProcessor.java:40-112).
- `UspV1ContextProcessor` fills `us_privacy` from SID 6 (JV/auction/gpp/processor/uspv1/UspV1ContextProcessor.java:40-79).
- Values are written back only when the original is null (JV/auction/gpp/AuctionGppService.java:94-165; also AMP, cookie_sync and setuid).

**Privacy modules** (JV/activity/infrastructure/privacy/**). Account config: `privacy.modules:[{code, enabled, skipRate, config}]`.

**`iab.usgeneral` (USNat):**

- It covers SIDs 7-12, with state sections mapped onto usnat. Config: `{skip_sids[], allow_personal_data_consent_2}` (JV/activity/infrastructure/creator/privacy/usnat/USNatModuleCreator.java:51-97).
- Activity mapping (JV/activity/infrastructure/privacy/usnat/USNatModule.java:33-38):

| Activities | Logic |
|---|---|
| syncUser, enrichUfpd | `USNatSyncUser` |
| transmitUfpd, transmitEids | `USNatTransmitUfpd` |
| transmitPreciseGeo | `USNatTransmitGeo` |
| fetchBids, transmitTid, reportAnalytics | abstain |

**`iab.uscustomlogic`:** `{sids[], normalize_flags, activity_config[{activities[], restrict_if_true: JsonLogic}]}` (JV/activity/infrastructure/creator/privacy/uscustomlogic/USCustomLogicModuleCreator.java:74-154).

**Module wiring:**

- `skipRate` is the percent chance the module abstains for a request (ActivityInfrastructureCreator.java:190-192).
- Results within a rule are combined with AND (JV/activity/infrastructure/rule/AndRule.java:24-39).

### 3.4 USP / CCPA

- **Signal:** `us_privacy` with character 2 = `Y` (JV/privacy/ccpa/Ccpa.java:29-73).
- **Enabled resolution:** account `privacy.ccpa.channel_enabled`, then account `enabled`, then host `ccpa.enforce`, which defaults to **true** (JV/auction/privacy/enforcement/CcpaEnforcement.java:76-89).
- **Exemptions:** bidders in `ext.prebid.nosale`, and bidders with `pbs-enforces-ccpa:false` (default true) (lines 91-114).
- **Masking:** full UFPD, all eids, IP, geo and device IDs (JV/auction/privacy/enforcement/mask/UserFpdCcpaMask.java:16-22). The bidder is still called.
- **User syncs:** `cookie_sync` rejects CCPA-enforced bidders (CookieSyncService.java:307-378). `setuid` has no CCPA check.

### 3.5 COPPA and LMT

**COPPA.** `regs.coppa==1` triggers the same mask as CCPA, for every bidder (JV/auction/privacy/enforcement/CoppaEnforcement.java:42-54; mask/UserFpdCoppaMask.java). The IP is also pre-masked (JV/auction/privacy/contextfactory/AuctionPrivacyContextFactory.java:75-97).

**LMT.** `lmt.enforce` with `device.lmt==1` forces every mask in `TcfEnforcement` (JV/auction/privacy/enforcement/TcfEnforcement.java:171-173, 197-216).

**ATT.** It is mapped to LMT (JV/auction/requestfactory/Ortb2ImplicitParametersResolver.java:321-398).

**Masking details** (JV/auction/privacy/enforcement/mask/UserFpdPrivacyMask.java:25-121):

- IPv4: the last octet is zeroed.
- IPv6: keeps the left 56 bits (`ipv6.anon-left-mask-bits`).
- Geo: lat/lon rounded to 2 decimals; `metro`, `city`, `zip`, `accuracy` and `ipservice` nulled; `country` and `region` kept.

### 3.6 Pipeline order

**Auction request** (JV/auction/requestfactory/AuctionRequestFactory.java:117-157), in order:

1. account
2. geo
3. GPP context
4. ActivityInfrastructure
5. raw-auction hooks
6. validation
7. TCF privacy context (IP pre-mask)
8. processed-auction hooks

**ExchangeService**, in order:

1. `fetchBids` filter (ExchangeService.java:508-517)
2. per-bidder user and device (buyeruid, eidpermissions)
3. `PrivacyEnforcementService.mask` (JV/auction/privacy/enforcement/PrivacyEnforcementService.java:26-46), which chains the Activity, CCPA, COPPA and TCF enforcements. The order is inferred from bean declaration order in JV/spring/config/PrivacyServiceConfiguration.java:442-461; there is no `@Order`.
4. TCF-blocked bidders rejected with `REQUEST_BLOCKED_PRIVACY` (ExchangeService.java:723-736)
5. TID

**Analytics.** Reporters are gated by TCF P7 per vendor ID, by `reportAnalytics`, and by per-adapter masking (AnalyticsReporterDelegator.java:107-140, 176-347).

**User syncs:**

- `cookie_sync`, in order: opt-out, then `skipwhen.gdpr` / `skipwhen.gpp_sid`, then host-vendor P1 (blocks all), then CCPA, then bidder P1, then `syncUser`.
- `setuid`, in order: invalid consent (400), opt-out (401), `syncUser` (451), then **both host-vendor P1 and bidder P1** (451) (SetuidHandler.java:212-291).

---

## 4. Where the Hosts disagree

"—" means the Host has no such mechanism.

### 4.1 Activity controls

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| Activities | 13, incl. accessDevice, enrichEids, transmitEids, loadExternalScript, accessRequestCredentials, acceptBid | 8; **no transmitEids**; has transmitUniqueRequestIds | 8; has transmitEids; no transmitUniqueRequestIds |
| Unenforced activities (parsed, no call site) | none found | enrichUfpd, transmitUniqueRequestIds | enrichUfpd (used only inside USNat) |
| How rules combine | priority levels: a deny at the same or higher priority wins; an allow stops lower priorities | first matching rule in config order wins | first non-abstaining rule wins; account rules before host rules |
| Rule with no `allow` | **deny** | `allow` is a bool, so a missing value is false (deny) | **allow** (true) |
| Rule conditions | arbitrary JS function on params (component, storage key, bid, ortb2, consent…) | componentName, componentType only (gppSid exists in code but cannot be configured) | component_type, component_name, gpp_sid, geo (country/region), gpc, plus `privacyreg` modules |
| Where configured | page `setConfig` | account `privacy.allowactivities` | account, plus an optional host `activity-infrastructure` |

### 4.2 TCF

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| P1 gates | Device Storage (accessDevice), syncUser, enrichEids, credentials | host cookie and bidder sync (cookie_sync: host and bidder; setuid: **host only**) | pixel sync (cookie_sync and setuid: **host and bidder**) |
| P2 gates | fetchBids (not the PBS adapter itself) | bidder call | bidder call |
| P4 gates | transmitUfpd and enrichUfpd | nothing specific | UFPD, device IDs and eids |
| eids/IDs pass when | any of P2-P10 (or P4 only, if configured) | any of P2-P10 | P4, or natural consent on any of P2-P10; `p4.eid.require_consent` and `exceptions` |
| P7 gates analytics | yes | **no** (analytics gated only by activities) | yes, per reporter vendor ID |
| SF1 | transmitPreciseGeo (rounding plus IP scrub) | PassGeo (rounding plus IP mask) | maskGeo and maskDeviceIp; IP also pre-masked before scope is known |
| Enforcement modes | enforcePurpose/enforceVendor booleans plus legal basis from GVL purposes; soft vendor exceptions | `full` / `basic` per purpose; account `basic_enforcement_vendors` | `no` / `basic` / `full` per purpose; `basic_enforcement_vendors`; GVL failure downgrades full to basic |
| Unknown gdpr | `defaultGdprScope` (default false) | `default_value` (required), overridden by geo + EEA list | `default-value` (required), plus `consent-string-means-in-scope`, geo lookup + EEA list |
| Channel scoping | — | account `channel_enabled` (amp/app/video/web/dooh), auction only | account `channel_enabled`; cookie_sync and setuid fall back to account/host `enabled` |
| Reads GPP section 2 for TCF | **no** | yes; `gpp_sid` overrides `regs.gdpr` | yes, but only fills fields that are null |
| No-consent outcome | missing CMP cancels the auction; timeout continues | malformed or missing consent in scope: no IDs; P2/SF1 per enforcement | in scope with invalid consent: restrictAll (auction, inferred); cookie_sync and setuid return 400 |

### 4.3 GPP / US state sections

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| US sections enforced | SIDs 7-12 via MSPA rules | **none** | SIDs 7-12 via `iab.usgeneral`, plus JsonLogic `iab.uscustomlogic` |
| MSPA activities by default | syncUser, enrichEids, transmitEids, enrichUfpd, transmitUfpd, transmitPreciseGeo; others opt-in via `restrictActivities` | — | syncUser, enrichUfpd, transmitUfpd, transmitEids, transmitPreciseGeo; fetchBids, transmitTid and reportAnalytics abstain |

### 4.4 USP / CCPA

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| Enforced | **no** (pass-through only) | yes, if enabled (host `ccpa.enforce` default **false**) | yes, if enabled (host `ccpa.enforce` default **true**) |
| Opt-out removes | — | device IDs, IP mask, `user.id`/`buyeruid`/`yob`/`gender`, `user.ext.eids` only, geo rounded | all UFPD, all `user.eids`, device IDs, IP, geo |
| Opt-out blocks user syncs | — | **no** (`CCPAAllowsBidderSync` never called) | cookie_sync yes; setuid no |

### 4.5 COPPA

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| Effect | sets `regs.coppa` only | scrubs IDs, demographics, `user.ext.eids`, IP; **removes geo entirely** | same mask as CCPA (geo rounded, not removed) |

### 4.6 Other signals and scrubbing

| Topic | Prebid.js | PBS-Go | PBS-Java |
|---|---|---|---|
| GPC | sets `regs.ext.gpc` from the browser | `Sec-GPC` header forwarded to bidders; no enforcement | `regs.ext.gpc` from header; usable as an activity condition and in USNat |
| `user.geo` under precise-geo denial | rounded | rounded | **not touched** (removed only under UFPD masking) |
| IP masking | `device.ip`/`ipv6` scrubbed | CIDR mask, `anon_keep_bits` (v4 24, v6 56, account-configurable) | v4 last octet zeroed; v6 left 56 bits |
| TID default | **off** unless `enableTIDs` | sent unless transmitTid denied | sent unless transmitTid denied or `createtids` |
| Device Storage gate | accessDevice activity (TCF P1, storageAllowed, storageControl) | uids cookie: written only by setuid, gated by syncUser + host P1 | uids cookie: written by setuid, gated by syncUser + host and bidder P1 |

## 5. Open points

- **PBS-Go eids under TCF/CCPA/LMT/COPPA:** whether ORTB 2.6 `user.eids` survives scrubbing is inferred from code (§2.5) and not tested.
- **PBS-Java enforcement order:** the order of the four `PrivacyEnforcement` beans is inferred from declaration order (§3.6).
- **PBS-Java doc/code mismatch:** the docs say `p4.eid.activity_transition` defaults to true; the code defaults it to false (§3.2).
- **Not examined:**
  - Prebid.js `consentManagementGcm`, `dsaControl` and `dataControllerModule`.
  - DSA handling in either PBS.
  - Bidder-level adapters that act on consent themselves.
