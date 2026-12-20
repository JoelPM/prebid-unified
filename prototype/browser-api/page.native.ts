// PROTOTYPE, throwaway. A typical GAM publisher page against the native Browser API.
// Read it side by side with page.pbjs.js: same page, same behavior, today's Prebid.js calls.
//
// What the page does:
//   1. two display slots (leaderboard multi-size, sidebar MPU) + one instream video unit
//   2. page first-party data (content category, a publisher segment)
//   3. initial auction -> GPT targeting -> GAM request, with a failsafe if Prebid never loads
//   4. a lazy-loaded slot on scroll, auctioned alone
//   5. sidebar refresh every 30 s
//   6. a listener that logs bidder latency, and the VAST tag for the player

import type { AdUnit, Prebid, Command } from './api.ts';

// Pretend the build emitted these from the Deployment's Manifests (see api.ts).
declare module './api.ts' {
  interface BidderParams {
    openx: { unit: string; delDomain?: string };
    rubicon: { accountId: number; siteId: number; zoneId: number };
    ix: { siteId: string; size?: [number, number] };
  }
}

declare const googletag: {
  cmd: { push(f: () => void): void };
  defineSlot(path: string, sizes: [number, number][], div: string): { addService(s: unknown): unknown };
  pubads(): { disableInitialLoad(): void; refresh(slots?: unknown[]): void; getSlots(): { getSlotElementId(): string }[] };
  enableServices(): void;
};
declare function loadPlayer(vastUrl: string | undefined): void;

// --- 0. bootstrap (inline, before the async bundle) -------------------------------------------
const q: Command[] | Prebid = (window.prebid = window.prebid || []);
const cmd = (f: Command) => q.push(f);

// --- 1. ad units are OpenRTB imps -------------------------------------------------------------
const leaderboard: AdUnit = {
  id: 'div-leaderboard',
  banner: { format: [{ w: 728, h: 90 }, { w: 970, h: 250 }] },
  ext: {
    gpid: '/1234/home/leaderboard',
    prebid: { bidder: { openx: { unit: '5401' }, rubicon: { accountId: 1, siteId: 2, zoneId: 3 } } },
  },
};
const sidebar: AdUnit = {
  id: 'div-sidebar',
  banner: { format: [{ w: 300, h: 250 }] },
  ext: {
    gpid: '/1234/home/sidebar',
    // Two IX placements on one ad unit: an array of params (Prebid.js: two entries in `bids`).
    prebid: { bidder: { ix: [{ siteId: '111' }, { siteId: '222' }], openx: { unit: '5402' } } },
  },
};
const preroll: AdUnit = {
  id: 'video-preroll',
  video: { mimes: ['video/mp4'], protocols: [2, 3, 5, 6], w: 640, h: 360, plcmt: 1, maxduration: 30 },
  ext: { gpid: '/1234/home/preroll', prebid: { bidder: { rubicon: { accountId: 1, siteId: 2, zoneId: 9 } } } },
};

// --- 2+3. first-party data, first auction -----------------------------------------------------
googletag.cmd.push(() => {
  googletag.pubads().disableInitialLoad();
  googletag.defineSlot('/1234/home/leaderboard', [[728, 90], [970, 250]], 'div-leaderboard');
  googletag.defineSlot('/1234/home/sidebar', [[300, 250]], 'div-sidebar');
  googletag.enableServices();
});

let sentToGam = false;
const sendToGam = () => {
  if (sentToGam) return;
  sentToGam = true;
  googletag.cmd.push(() => googletag.pubads().refresh());
};
setTimeout(sendToGam, 3000); // failsafe: Prebid bundle never loaded

cmd(async (pb) => {
  pb.setRequestDefaults({
    site: { content: { cat: ['IAB17'] } },
    user: { data: [{ name: 'pub.example', segment: [{ id: 'sports-fan' }] }] },
  });

  pb.on('bidderDone', ({ outcome, ms }) => console.log(`${outcome.bidder}: ${outcome.status} in ${ms} ms`));

  const result = await pb.auction({ imp: [leaderboard, sidebar, preroll] }, { timeout: 1500 });

  googletag.cmd.push(() => {
    pb.adServer?.apply(result, { adUnits: ['div-leaderboard', 'div-sidebar'] });
    sendToGam();
  });

  // GAM Ad Server Module output: the VAST tag URL for the video ad unit.
  loadPlayer(result.adServer?.output['video-preroll']?.['vastUrl'] as string | undefined);
});

// --- 4. lazy-loaded slot ----------------------------------------------------------------------
function onScrollIntoView(div: string, size: [number, number]) {
  cmd(async (pb) => {
    const unit: AdUnit = { id: div, banner: { format: [{ w: size[0], h: size[1] }] }, ext: { gpid: `/1234/home/${div}`, prebid: { bidder: { openx: { unit: '5403' } } } } };
    const result = await pb.auction({ imp: [unit] });
    googletag.cmd.push(() => {
      const slot = googletag.defineSlot(`/1234/home/${div}`, [size], div);
      pb.adServer?.apply(result);
      googletag.pubads().refresh([slot]);
    });
  });
}
onScrollIntoView('div-infeed-1', [300, 250]);

// --- 5. refresh -------------------------------------------------------------------------------
setInterval(() => cmd(async (pb) => {
  const result = await pb.auction({ imp: [sidebar] });
  googletag.cmd.push(() => {
    pb.adServer?.apply(result);
    const slot = googletag.pubads().getSlots().find((s) => s.getSlotElementId() === 'div-sidebar');
    googletag.pubads().refresh(slot ? [slot] : undefined);
  });
}), 30_000);

export {};
