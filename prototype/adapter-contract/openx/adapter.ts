// PROTOTYPE, throwaway. OpenX ported once, from Prebid.js modules/openxBidAdapter.js (206 lines,
// plus ortbConverter) and PBS-Go adapters/openx/openx.go (315 lines). Runs unchanged in every
// Environment; the only per-Environment data is the Manifest part.
import type { AdapterCode, AdapterError, AdapterImp, Bid, BidMeta, BidResponse, Imp, Ext } from '../contract.ts';
import type { OpenxPartConfig } from './manifest.ts';

/** Generated from params.schema.json in the real thing. */
export interface OpenxParams {
  unit?: string | number;
  delDomain?: string;
  platform?: string;
  customFloor?: string | number;
  customParams?: Record<string, string | string[]>;
  coppa?: boolean;
  test?: boolean;
  doNotTrack?: boolean;
  response_template_name?: string;
  video?: Record<string, unknown>;
}

export const openx: AdapterCode<OpenxParams, {}, OpenxPartConfig> = {
  checkParams({ imp, params }) {
    // Prebid.js rule: a sized banner may omit unit; anything else needs it. (PBS-Go: unit always.)
    const sizedBanner = (imp.banner?.format?.length ?? 0) > 0 || imp.banner?.w !== undefined;
    if (params.unit === undefined && !sizedBanner) return 'unit is required unless the imp is a sized banner';
    return undefined;
  },

  buildRequests({ request, imps }, ctx) {
    const errors: AdapterError[] = [];
    const first = imps[0].params; // request-level params come from the first imp (PBS-Go: the last)

    const ext: Ext = { bc: ctx.partConfig.bc };
    if (ctx.partConfig.sendPrebidVersion) ext.pv = ctx.prebidVersion;
    if (first.delDomain) ext.delDomain = first.delDomain;
    if (first.platform) ext.platform = first.platform;
    if (first.response_template_name) ext.response_template_name = first.response_template_name;

    const body = {
      ...request,
      imp: imps.map(toOpenxImp),
      ext,
      ...(first.coppa ? { regs: { ...request.regs, coppa: 1 } } : {}),
      ...(first.test ? { test: 1 } : {}),
    };

    return {
      requests: [{
        method: 'POST',
        url: ctx.endpoint,
        headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' },
        body,
        impIds: imps.map(i => i.imp.id),
      }],
      errors,
    };
  },

  interpretResponse({ body }) {
    const res = body as BidResponse;
    const bids = (res.seatbid ?? []).flatMap(sb => (sb.bid ?? []).map(bid => ({ bid, meta: openxMeta(bid) })));
    return { bids, currency: res.cur || 'USD' };
  },
};

function toOpenxImp({ imp, params }: AdapterImp<OpenxParams>): Imp {
  const out: Imp = { ...(imp as Imp) };
  if (params.unit !== undefined) out.tagid = String(params.unit);

  const customFloor = Number(params.customFloor);
  if (!out.bidfloor && customFloor > 0) out.bidfloor = customFloor;

  const ext: Ext = { ...imp.ext };
  if (params.customParams) ext.customParams = params.customParams;
  if (Object.keys(ext).length) out.ext = ext; else delete out.ext;

  if (imp.video) {
    const { ext: _dropped, ...video } = { ...imp.video, ...params.video };
    out.video = imp.rwdd === 1 ? { ...video, ext: { rewarded: 1 } } : video;
  }
  return out;
}

function openxMeta(bid: Bid): BidMeta | undefined {
  const e = bid.ext as { dsp_id?: unknown; buyer_id?: unknown; brand_id?: unknown } | undefined;
  if (!e) return undefined;
  const int = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : undefined; };
  const meta: BidMeta = { networkId: int(e.dsp_id), advertiserId: int(e.buyer_id), brandId: int(e.brand_id) };
  return meta.networkId || meta.advertiserId || meta.brandId ? meta : undefined;
}
