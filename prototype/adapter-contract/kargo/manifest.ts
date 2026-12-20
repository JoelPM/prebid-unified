// PROTOTYPE, throwaway. Kargo's Manifest. Two parts with DIFFERENT code: the Browser speaks
// Kargo's proprietary "Kraken" format, the Server forwards OpenRTB to a different endpoint.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

export const manifest = {
  code: 'kargo',
  owner: 'Kargo',
  version: '2.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 972,
  params: { ...params, properties: { ...params.properties, socialCanvas: { type: 'object', description: 'Prebid.js-only today' } } },
  parts: {
    browser: {
      code: './browser.ts',
      capabilities: ['fetch', 'deviceStorage'],
      fetchOrigins: ['https://krk2.kargo.com'],
      endpoint: 'https://krk2.kargo.com/api/v1/prebid',
      deviceStorage: { cookies: ['krg_crb'], localStorage: ['krg_crb', 'pageViewId', 'pageViewTimestamp', 'pageViewUrl'] },
    },
    server: {
      code: './server.ts',
      capabilities: ['fetch'],
      fetchOrigins: ['https://krk2.kargo.com'],
      endpoint: 'https://krk2.kargo.com/api/v1/openrtb',
      responseFormat: 'openrtb',
    },
    // An Edge part could reuse server.ts, or browser.ts with Edge reading first-party krg_crb
    // from the request's Cookie header; that's Kargo's choice to make in the Manifest.
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native'],
    channels: ['site', 'app'],
    floorCurrency: 'USD',
    responseFormat: 'json', // Browser: a map of bids, not OpenRTB. Server parts would say 'openrtb'.
    compression: 'gzip',
    bidDefaults: { ttl: 300, netRevenue: true },
    userSync: {
      image: { url: 'https://crb.kargo.com/api/v1/dsync/PrebidServer?gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&gpp={{gpp}}&gpp_sid={{gpp_sid}}&r={{redirect}}', userMacro: '$UID' },
    },
  },
} satisfies AdapterManifest;
