// PROTOTYPE, throwaway. OpenX's Manifest: data only, read by the build and the pre-deploy check
// without loading adapter.ts.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

export interface OpenxPartConfig {
  /** OpenX's integration id ("bidder config"); it tells OpenX which integration is calling. */
  bc: string;
  /** Prebid.js sends ext.pv; PBS-Go doesn't. */
  sendPrebidVersion?: boolean;
}

export const manifest = {
  code: 'openx',
  owner: 'OpenX',
  version: '3.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 69,
  params,
  parts: {
    // Today these really are two integrations: different endpoint, different `bc`.
    browser: {
      capabilities: ['fetch'],
      fetchOrigins: ['https://rtb.openx.net'],
      endpoint: 'https://rtb.openx.net/openrtbb/prebidjs',
      partConfig: { bc: 'hb_pb_ortb_2.0', sendPrebidVersion: true },
    },
    server: {
      capabilities: ['fetch'],
      fetchOrigins: ['http://rtb.openx.net'],
      endpoint: 'http://rtb.openx.net/prebid',
      partConfig: { bc: 'hb_pbs_1.0.0' },
    },
    // No edge part: an Operator can't assign OpenX to Edge until OpenX ships one
    // (it would almost certainly be `server` with a different bc).
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native'],
    channels: ['site', 'app'],
    floorCurrency: 'USD',
    responseFormat: 'openrtb',
    compression: 'gzip',
    bidDefaults: { ttl: 300, netRevenue: true },
    userSync: {
      iframe: {
        url: 'https://u.openx.net/w/1.0/cm?id=891039ac-a916-42bb-a651-4be9e3b201da&ph=a3aece0c-9e80-4316-8deb-faf804779bd1&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&gpp={{gpp}}&gpp_sid={{gpp_sid}}&r={{redirect}}',
        userMacro: '{OPENX_ID}',
      },
      image: {
        url: 'https://rtb.openx.net/sync/prebid?gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&gpp={{gpp}}&gpp_sid={{gpp_sid}}&r={{redirect}}',
        userMacro: '${UID}',
      },
    },
  },
} satisfies AdapterManifest<OpenxPartConfig>;
