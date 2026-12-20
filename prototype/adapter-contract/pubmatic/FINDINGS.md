# PubMatic against the Adapter contract (PROTOTYPE, throwaway)

```
node prototype/adapter-contract/run.ts --only=pubmatic [--verbose]
```

## Result

| | PBS-Go fixtures (23) | Code |
|---|---|---|
| PubMatic | **18 pass, 3 pass\*, 2 KD, 0 fail** | `adapter.ts` 266 lines, **one file for both parts**; vs Prebid.js 883 (plus ortbConverter, dealUtils, percentInView) + PBS-Go 719 |

The three `pass*` fixtures:
- **The invalid-`adSlot` fixture and the invalid native `adm` fixture** produce the same error texts as PBS-Go, because the adSlot check lives in `checkParams`.
- **The audio-only imp** is rejected by Core's media-type filter, with different wording.

The two Known Differences:
- **`exemplary--fledge.json`:** PAAPI auction configs (no PAAPI output). The request and bids match.
- **`supplemental--app.json`:** PBS-Go reports a spurious `expect { or n, but found` error for every bid without `ext`, because it unmarshals nil bytes. The bid matches.

**One fixture adaptation, documented in `suite.ts`:** 11 fixtures have no `request.ext`. Real PBS always sends one (`ext.prebid` is always set), and PBS-Go writes `wrapper.biddercode` only when `request.ext` exists. Those fixtures get `ext: {}` and expect `biddercode`.

## Contract changes needed (all additive, marked `v3 (pubmatic)`)

`contract.ts`:
1. **`AdapterContext.bidderCode: string`**: the code the Operator runs the Adapter under, which is an alias when one is defined. PBS-Go took it from `ext.prebid.aliases` and Prebid.js from `bidderRequest.bidderCode`. Core strips `ext.prebid`, so it has to arrive another way.
2. **`AdapterContext.alternateBidderCodes?: readonly string[] | 'all'`**: the seats the Operator allows this bidder to bid as. PBS-Go took them from `ext.prebid.alternatebiddercodes` and Prebid.js from `bidderSettings.allowedAlternateBidderCodes`. PubMatic sends them as `ext.marketplace.allowedbidders`.
3. **`BuildRequestsInput.requestParams?: Record<string, unknown>`**: request-level params from `ext.prebid.bidderparams.<code>` (PubMatic's `wrapper`, `acat`). The Manifest doesn't schema them yet; it probably should, with a `requestParams` schema next to `params`.
4. **`AdapterBid.dealPriority?`** (PBS `prebiddealpriority`) and **`AdapterBid.targeting?: Record<string, string>`** (Prebid.js `hb_buyid_pubmatic` from `seatbid.ext.buyid`).
5. **`userSyncs` input gets `params?`**: the Browser sync URL is keyed on `publisherId`.
6. **`bidDefaults.ttlByMediaType?`**: Prebid.js uses banner 360, video and native 1800. It's data, not code.

`core-sim.ts`: `CoreOptions.bidderCode / alternateBidderCodes / requestParams`, `contextFor` sets the two context fields, `runBidder` passes `requestParams`, and bids carry `dealPriority` and `targeting`, with a per-media-type TTL.

## The five open decisions

1. **Environment hidden from code, one code per part allowed: holds.** One file serves both parts.
   - **Per-part data:** the endpoint differs only in a query parameter (`?source=prebid-client` vs `prebid-server`). `partConfig` carries `wp`/`wv` and `sendEpochAndWiid`. That flag is the same smell as OpenX's `sendPrebidVersion`: an Environment check under another name.
   - **Prebid.js-only params:** `profId`/`verId`, `deals`, `bcat`, `gender`/`yob`, `kadpageurl` and `hashedKey` are applied in every Environment, since PBS traffic doesn't carry them today.
   - **`window.location`:** the `pubmaticTest=true` check now reads `site.page`, which works everywhere.
2. **User syncs:** the Server's `/cookie_sync` fits the Manifest data (fixed `p=159706`). **The Browser doesn't:** its URL is `…?p=<publisherId>`, so it needs the hook, now with params. That makes 3 of 4 Browser integrations needing more than data (OpenX, Kargo, PubMatic).
3. **No PAAPI:** costs one Known Difference (`fledge.json`). PBS-Go forwards `imp.ext.ae`, while Prebid.js deletes `ae`/`igs`/`paapi`. The port keeps PBS-Go's forwarding.
4. **Only 200s reach the Adapter:** holds. PBS-Go's 204/400/other handling is exactly Core's default.
5. **Params beside the imp:** holds, but PubMatic shows that **params aren't only per-imp**. There are request-level params (`ext.prebid.bidderparams`), and per-imp params that are really request-level and merged across imps: the first non-empty `publisherId`, and `wrapper` filled from imps until both values are known. Prebid.js has the same thing in another shape (`profId`/`verId` strings vs `wrapper.profile`/`version` ints).

## What couldn't be ported (Prebid.js-only)

- **`onBidWon` → `cpmAdjustment`:** the handler accumulates currency-adjustment stats in a module variable, and the *next* request sends them as `ext.cpmAdjustment`. There's no Adapter state in the contract. Core knows original vs converted CPM, so it could supply this as data, or it becomes a Known Difference.
- **Viewability** (`imp.ext.viewability`): this measures the ad slot's DOM element (`getAdUnitElement` + `percentInView`). It would need a Browser-only Core input per imp (e.g. `AdapterImp.viewability`) or a Rendering-side Capability. Not ported.
- **Outstream renderer** (`outstreamAU`): this installs a Blue Billywig renderer. A bid can't carry a renderer under this contract. It belongs to Video Provider / Rendering, so it's a Known Difference for now.
- **`device.js=1` and `device.connectiontype`:** these are OpenRTB fields Browser Core should fill for every bidder.
- **`imp.displaymanager='Prebid.js'`:** Browser Core's job too.
- **`ortb2.ext.prebid.previousauctioninfo`:** Core strips `ext.prebid`. Previous-auction info is a Core feature and would need its own input.
- **`optimizeImps`:** Prebid.js merges two PubMatic bids on the same ad unit into one imp. Prebid Unified needs to decide how Browser Core represents the same bidder twice on one ad unit (PBS only allows it through aliases). That's a Core question, not an Adapter one.
- **Custom bid fields** read by PubMatic's own Analytics Module (`pm_seat`, `pm_dspid`, `sspID`, `partnerImpId`, `dealChannel`, `referrer`): dropped. A Vendor's Adapter and Analytics Module can only share data through Public API event payloads, so these would have to move into `meta`.
- **`jwplayer` RTD segments, IM segments and IAS brand safety into `key_val`:** this is RTD data read from `ortb2`. It's portable from `user.ext.data` / `site.ext.data`, but not ported here.
- **Per-media-type floors** in `imp.banner.ext.bidfloor` for multi-format imps: Core resolves one floor per imp, so this is a Known Difference unless Core carries per-format floors.

## Known Differences the port takes on

vs Prebid.js:
- `imp.ext` is PBS-Go's whitelist (keywords, `key_val`, `pmZoneId`, `dfp_ad_unit_code`, `ae`, `gpid`, `skadn`) plus `pbcode`. Prebid.js forwarded all of `imp.ext` (`data`, `tid`, …).
- The banner keeps its primary size in `format`, and `pos` isn't defaulted.
- `cur` isn't forced to `['USD']`. `at` comes from Browser Core.
- `dctr` segments aren't trimmed.
- `ext.cpmAdjustment` and `ext.previousAuctionInfo` aren't sent. `wiid` is `source.tid`, not a UUID.
- Native `adm` keeps escaped backslashes (Prebid.js strips every `\`, which is a bug).
- A bid without `mtype` is an error (PBS-Go rule) instead of using the imp's single media type.

vs PBS-Go:
- `pbcode` is sent when Core knows the ad unit code. Real PBS traffic has `imp.ext.prebid.adunitcode`; fixtures don't.
- Prebid.js-only params now work on the Server.
- `biddercode` is always sent (see the fixture adaptation above).
- No spurious error for a bid without `ext`.

## Surprises

- **The Adapter was reaching into `ext.prebid` for three different Core concepts:** request-level bidder params, the alias name, and alternate bidder codes. All three are Operator config Core already holds. "Core strips `ext.prebid`" is right, but it means the contract must hand back whatever Adapters legitimately used from it. Expect the other big Adapters to need more of this.
- **PBS-Go's `biddercode` depends on whether `request.ext` exists**, and it takes the *first alias in the map* even if this bidder isn't that alias.
- **Byte-exact native extraction:** PBS-Go copies the `native` member's raw bytes, so re-serializing changes the `adm` string (escaped `\/` in `jstracker`). The port needed a small raw-span JSON scanner. prebid-core hit the same issue. A contract helper (`rawMember(json, key)`) would save every native bidder from writing one.
