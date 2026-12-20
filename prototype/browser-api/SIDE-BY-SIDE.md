# PROTOTYPE: every `pbjs` call, and where it lands

Source for the `pbjs` surface: [What features make up the union…](https://github.com/JoelPM/prebid-unified/issues/2) §3c. **Native** = the native API in [`api.ts`](api.ts). **Deployment** = build-time Operator config, not a page call. **Facade** = the `pbjs` Migration Shim keeps it working on its own state ([`facade.ts`](facade.ts)). **KD** = Known Difference.

## Methods

| `pbjs` | Native | Notes |
|---|---|---|
| `que.push` / `cmd.push` | `prebid.push(pb => …)` | Same queue pattern; the callback gets the API instead of reading a global |
| `version`, `libLoaded` | `pb.version`, `pb.deployment` | |
| `addAdUnits`, `removeAdUnit`, `adUnits` | none: imps go with each `auction()` | Facade keeps the registry |
| `requestBids({adUnits, adUnitCodes, timeout, bidsBackHandler, ortb2, labels, ttlBuffer})` | `pb.auction({imp, …PageRequest}, {timeout, signal})` → `Promise<AuctionResult>` | `labels` / size mapping: Deployment or KD (open) |
| `setConfig({ortb2})`, `mergeConfig({ortb2})` | `pb.setRequestDefaults()` | |
| `setBidderConfig({ortb2})` | `setRequestDefaults({bidders})` | |
| `setConfig` (all other keys), `getConfig`, `readConfig` | Deployment; `pb.configure()` only for keys the Deployment declares page-overridable | Facade warns on the rest |
| `aliasBidder`, `bidderSettings` | Deployment | Aliases are Operator-defined ([Manifest](https://github.com/JoelPM/prebid-unified/issues/15)) |
| `registerBidAdapter`, `registerAnalyticsAdapter` | none | KD ([ADR 0004](../../docs/adr/0004-migration-shims-are-frozen-translators.md)) |
| `enableAnalytics` | Deployment | Analytics Modules are built in |
| `onEvent`, `offEvent` | `pb.on()` returns its unsubscribe | Name map below |
| `getEvents` | none | Facade buffers if anyone needs it |
| `renderAd(doc, adId)`, `renderBid` | `pb.render(target, bid \| adId)` | Creative postMessage protocol stays native |
| `getAdserverTargeting*` | `result.targeting` | Keys stay `hb_*` |
| `setTargetingForGPTAsync`, `setTargetingForAst` | `pb.adServer.apply(result)` | The Deployment's Ad Server Module (GAM, AST…) |
| `adServers.gam.buildVideoUrl` | `result.adServer.output[code].vastUrl` | The Ad Server Module runs in the auction ([Stages](https://github.com/JoelPM/prebid-unified/issues/11)) |
| `getBidResponses*`, `getNoBids*`, `getBidResponseByAdId` | `result.bids`, `result.outcomes` | Native keeps no queryable history; facade does |
| `getHighestCpmBids`, `getBestBids`, `getHighestUnusedBidResponseForAdUnitCode` | `result.winners` | "Unused" is facade state |
| `getAllWinningBids`, `getAllPrebidWinningBids` | `bidWon` events | Facade state |
| `markWinningBidAsUsed`, `triggerBilling` | `pb.track(bid, 'won' \| 'billable')` | |
| `triggerUserSyncs`, `removeUserSyncs` | Deployment (`userSync` timing) | Open: does any page need a manual trigger? |
| `clearAllAuctions`, `refreshPageViewId` | `pb.newPageView()` | |
| `getConsentMetadata` | `pb.consent()` | |
| `getUserIds*`, `getUserIdsAsEids`, `getEncryptedEidsForSource` | `pb.userIds()` (OpenRTB EIDs, async) | Sync legacy getters: facade caches the last value, else KD |
| `refreshUserIds`, `registerSignalSources` | open | |
| `convertCurrency` | none | Facade, from the currency feature's rates |
| `getStorageUseDisclosures` | none | Build output from Manifests, not a page call |

## Events

| `pbjs` event | Native event |
|---|---|
| `auctionInit`, `requestBids`, `beforeRequestBids` | `auctionStart` |
| `bidRequested`, `beforeBidderHttp` | `bidderRequest` |
| `bidResponse`, `bidAccepted`, `bidAdjustment` | `bidAccepted` (price already adjusted) |
| `bidRejected` | `bidRejected` |
| `noBid`, `bidTimeout`, `bidderError`, `bidderDone` | `bidderDone` with `outcome.status` |
| `auctionTimeout`, `auctionEnd` | `auctionEnd` |
| `setTargeting` | `adServerApplied` |
| `bidWon` | `bidWon` |
| `adRenderSucceeded` / `adRenderFailed`, `staleRender`, `expiredRender` | `renderSucceeded` / `renderFailed` with `reason` |
| `bidViewable`, `billableEvent`, `bidClick` | `bidViewable`, `bidBillable`, `bidClicked` |
| `tcf` | `consentChanged` |
| `bidClickInferred`, `browserIntervention`, `auctionDebug`, `pbsAnalytics`, `beforePbsHttp` | none (KD, or debug-only: open) |

40-odd events become 14. The same catalogue is what Analytics Modules receive through the Public API, which fills in the "Public API event types" fog.
