// PROTOTYPE, throwaway. The same page as page.native.ts, written against Prebid.js 10 today.
// The pbjs facade (Migration Shim, ADR 0004) must keep exactly this code working.

var pbjs = window.pbjs = window.pbjs || {};
pbjs.que = pbjs.que || [];

// --- 1. ad units: Prebid.js's own shape, converted to OpenRTB inside Prebid.js ----------------
var adUnits = [{
  code: 'div-leaderboard',
  mediaTypes: { banner: { sizes: [[728, 90], [970, 250]] } },
  ortb2Imp: { ext: { gpid: '/1234/home/leaderboard' } },
  bids: [
    { bidder: 'openx', params: { unit: '5401' } },
    { bidder: 'rubicon', params: { accountId: 1, siteId: 2, zoneId: 3 } },
  ],
}, {
  code: 'div-sidebar',
  mediaTypes: { banner: { sizes: [[300, 250]] } },
  ortb2Imp: { ext: { gpid: '/1234/home/sidebar' } },
  bids: [
    { bidder: 'ix', params: { siteId: '111' } },
    { bidder: 'ix', params: { siteId: '222' } },
    { bidder: 'openx', params: { unit: '5402' } },
  ],
}, {
  code: 'video-preroll',
  mediaTypes: { video: { context: 'instream', playerSize: [640, 360], mimes: ['video/mp4'], protocols: [2, 3, 5, 6], plcmt: 1, maxduration: 30 } },
  bids: [{ bidder: 'rubicon', params: { accountId: 1, siteId: 2, zoneId: 9 } }],
}];

// --- 2+3. config, first auction ---------------------------------------------------------------
googletag.cmd.push(function () {
  googletag.pubads().disableInitialLoad();
  googletag.defineSlot('/1234/home/leaderboard', [[728, 90], [970, 250]], 'div-leaderboard').addService(googletag.pubads());
  googletag.defineSlot('/1234/home/sidebar', [[300, 250]], 'div-sidebar').addService(googletag.pubads());
  googletag.enableServices();
});

var sentToGam = false;
function sendToGam() {
  if (sentToGam) return;
  sentToGam = true;
  googletag.cmd.push(function () { googletag.pubads().refresh(); });
}
setTimeout(sendToGam, 3000);

pbjs.que.push(function () {
  // Everything below is runtime config today; natively most of it is Deployment config.
  pbjs.setConfig({
    priceGranularity: 'medium',                           // -> Deployment
    enableSendAllBids: false,                             // -> Deployment
    consentManagement: { gdpr: { cmpApi: 'iab', timeout: 8000 } },        // -> Deployment
    userSync: { userIds: [{ name: 'sharedId', storage: { type: 'cookie', name: '_sharedid', expires: 365 } }] }, // -> Deployment
    currency: { adServerCurrency: 'USD' },                // -> Deployment
    ortb2: {                                              // -> pb.setRequestDefaults
      site: { content: { cat: ['IAB17'] } },
      user: { data: [{ name: 'pub.example', segment: [{ id: 'sports-fan' }] }] },
    },
  });

  pbjs.onEvent('bidderDone', function (bidderRequest) {
    console.log(bidderRequest.bidderCode + ': done in ' + (bidderRequest.serverResponseTimeMs || '?') + ' ms');
  });

  pbjs.addAdUnits(adUnits);
  pbjs.requestBids({
    timeout: 1500,
    bidsBackHandler: function () {
      googletag.cmd.push(function () {
        pbjs.setTargetingForGPTAsync(['div-leaderboard', 'div-sidebar']);
        sendToGam();
      });
      var videoBid = pbjs.getHighestCpmBids('video-preroll')[0];
      loadPlayer(pbjs.adServers.gam.buildVideoUrl({
        adUnit: adUnits[2],
        bid: videoBid,
        params: { iu: '/1234/home/preroll' },
      }));
    },
  });
});

// --- 4. lazy-loaded slot ----------------------------------------------------------------------
function onScrollIntoView(div, size) {
  pbjs.que.push(function () {
    pbjs.addAdUnits([{ code: div, mediaTypes: { banner: { sizes: [size] } }, ortb2Imp: { ext: { gpid: '/1234/home/' + div } }, bids: [{ bidder: 'openx', params: { unit: '5403' } }] }]);
    pbjs.requestBids({
      adUnitCodes: [div],
      bidsBackHandler: function () {
        googletag.cmd.push(function () {
          var slot = googletag.defineSlot('/1234/home/' + div, [size], div).addService(googletag.pubads());
          pbjs.setTargetingForGPTAsync([div]);
          googletag.pubads().refresh([slot]);
        });
      },
    });
  });
}
onScrollIntoView('div-infeed-1', [300, 250]);

// --- 5. refresh -------------------------------------------------------------------------------
setInterval(function () {
  pbjs.que.push(function () {
    pbjs.requestBids({
      adUnitCodes: ['div-sidebar'],
      bidsBackHandler: function () {
        googletag.cmd.push(function () {
          pbjs.setTargetingForGPTAsync(['div-sidebar']);
          var slot = googletag.pubads().getSlots().find(function (s) { return s.getSlotElementId() === 'div-sidebar'; });
          googletag.pubads().refresh(slot ? [slot] : undefined);
        });
      },
    });
  });
}, 30000);
