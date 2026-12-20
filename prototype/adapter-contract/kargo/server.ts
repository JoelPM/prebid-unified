// PROTOTYPE, throwaway. Kargo's Server part, from PBS-Go adapters/kargo (92 lines): OpenRTB
// passthrough. The one change the contract forces: Core strips params out of imp.ext, and Kargo's
// server reads them from imp.ext.bidder, so a passthrough Adapter has to put them back.
import type { AdapterCode, BidResponse, Ext, MediaType } from '../contract.ts';

export interface KargoParams { placementId?: string; adSlotID?: string; socialCanvas?: Ext }

export const kargoServer: AdapterCode<KargoParams> = {
  buildRequests({ request, imps }, ctx) {
    return {
      requests: [{
        method: 'POST', url: ctx.endpoint,
        body: { ...request, imp: imps.map(({ imp, params }) => ({ ...imp, ext: { ...imp.ext, bidder: params } })) },
        impIds: imps.map(i => i.imp.id),
      }],
    };
  },
  interpretResponse({ body }) {
    const res = body as BidResponse;
    return {
      currency: res.cur,
      bids: (res.seatbid ?? []).flatMap(sb => (sb.bid ?? []).map(bid => {
        const mt = (bid.ext as { mediaType?: string } | undefined)?.mediaType;
        return { bid, mediaType: (mt === 'video' || mt === 'native' ? mt : 'banner') as MediaType };
      })),
    };
  },
};
