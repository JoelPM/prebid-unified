// PROTOTYPE, throwaway. PubMatic's Manifest.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

export interface PubmaticPartConfig {
  /** OpenWrap integration tag (wrapper.wp) and version (wrapper.wv); Prebid.js sends them, PBS-Go doesn't. */
  wp?: string;
  wv?: string;
  /** Prebid.js sends ext.epoch and wrapper.wiid; PBS-Go doesn't. */
  sendEpochAndWiid?: boolean;
}

export const manifest = {
  code: 'pubmatic',
  owner: 'PubMatic',
  version: '2.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 76,
  params,
  parts: {
    // One code. Same host; the `source` query param tells PubMatic's translator which integration is calling.
    browser: {
      capabilities: ['fetch'], fetchOrigins: ['https://hbopenbid.pubmatic.com'],
      endpoint: 'https://hbopenbid.pubmatic.com/translator?source=prebid-client',
      partConfig: { wp: 'pbjs', wv: 'prebid_unified_{{version}}', sendEpochAndWiid: true },
    },
    server: {
      capabilities: ['fetch'], fetchOrigins: ['https://hbopenbid.pubmatic.com'],
      endpoint: 'https://hbopenbid.pubmatic.com/translator?source=prebid-server',
    },
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native'],
    channels: ['site', 'app'],
    floorCurrency: 'USD',
    responseFormat: 'openrtb',
    compression: 'gzip',
    bidDefaults: { ttl: 360, netRevenue: true, ttlByMediaType: { banner: 360, video: 1800, native: 1800 } },
    // Server /cookie_sync. The Browser sync URL carries publisherId, so the Browser uses the userSyncs hook.
    userSync: {
      iframe: { url: 'https://ads.pubmatic.com/AdServer/js/user_sync.html?gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&predirect={{redirect}}', userMacro: '' },
      image: { url: 'https://image8.pubmatic.com/AdServer/ImgSync?p=159706&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&pu={{redirect}}', userMacro: '#PMUID' },
    },
  },
} satisfies AdapterManifest<PubmaticPartConfig>;
