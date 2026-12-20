// PROTOTYPE, throwaway. Index Exchange's Manifest. Two parts with DIFFERENT code: the Browser
// endpoint takes IX's own OpenRTB dialect and answers in CENTS; the Server endpoint takes plain
// OpenRTB (params left in imp.ext.bidder) and answers in dollars.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

export interface IxPartConfig { pbsp: string }

export const manifest = {
  code: 'ix',
  owner: 'Index Exchange',
  version: '2.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 10,
  params,
  config: {
    type: 'object',
    properties: {
      exchangeId: { type: ['string', 'number'], description: 'Prebid.js config.exchangeId; waives siteId' },
      firstPartyData: { type: 'object', additionalProperties: { type: 'string' }, description: 'Prebid.js config.ix.firstPartyData: query params appended to site.page' },
    },
  },
  parts: {
    browser: {
      code: './browser.ts',
      capabilities: ['fetch', 'deviceStorage'],
      fetchOrigins: ['https://htlb.casalemedia.com'],
      endpoint: 'https://htlb.casalemedia.com/openrtb/pbjs',
      deviceStorage: { localStorage: ['ix_features'] },
      responseFormat: 'openrtb',
    },
    server: {
      code: './server.ts',
      capabilities: ['fetch'],
      // PBS-Go ships IX disabled with no default endpoint; the Operator must configure it.
      fetchOrigins: ['https://pbs.casalemedia.com'],
      endpoint: 'https://pbs.casalemedia.com/pbs',
      partConfig: { pbsp: 'unified' },
    },
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native', 'audio'],
    channels: ['site', 'app'],
    responseFormat: 'openrtb',
    bidDefaults: { ttl: 300, netRevenue: true },
    userSync: {
      // Browser iframe sync is a fixed URL: data fits.
      iframe: { url: 'https://ssum-sec.casalemedia.com/usermatch?s=184674&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&gpp={{gpp}}&gppsid={{gpp_sid}}&cb={{redirect}}' },
      image: { url: 'https://ssum.casalemedia.com/usermatchredir?s=194962&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&gpp={{gpp}}&gppsid={{gpp_sid}}&cb={{redirect}}' },
    },
  },
} satisfies AdapterManifest<IxPartConfig>;
