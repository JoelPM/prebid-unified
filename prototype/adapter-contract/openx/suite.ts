// PROTOTYPE, throwaway.
import { browserRequest, showBrowser, type Suite } from '../harness.ts';
import { manifest } from './manifest.ts';
import { openx } from './adapter.ts';

export const suite: Suite = {
  name: 'openx', manifest, server: openx,
  knownDifferences: { 'fledge.json': 'PAAPI auction configs: no PAAPI output in the contract; bids match' },
  browser() {
    showBrowser('openx (browser part, same code as server)', manifest, openx, browserRequest([
      { code: 'top', banner: [[728, 90]], floor: [1.2, 'EUR'], bidder: 'openx', params: { delDomain: 'se-demo-d.openx.net', customParams: { key1: 'v1' } } },
      { code: 'video1', video: { mimes: ['video/mp4'], w: 640, h: 480, plcmt: 1 }, bidder: 'openx', params: { unit: '1611023124', delDomain: 'se-demo-d.openx.net', video: { protocols: [2, 3] } } },
    ]), () => ({ status: 200, body: { cur: 'USD', seatbid: [{ bid: [{ id: 'b1', impid: 'imp-top', price: 2.1, adm: '<div/>', mtype: 1, ext: { dsp_id: '123', buyer_id: '456' } }] }] } }));
  },
};
