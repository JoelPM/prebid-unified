// PROTOTYPE, throwaway. Smaato's Manifest.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

export interface SmaatoPartConfig { client: string }

export const manifest = {
  code: 'smaato',
  owner: 'Smaato',
  version: '2.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 82,
  params,
  parts: {
    // One code, same endpoint; only the client string differs (it's how Smaato tells integrations apart).
    browser: { capabilities: ['fetch'], fetchOrigins: ['https://prebid.ad.smaato.net'], endpoint: 'https://prebid.ad.smaato.net/oapi/prebid', partConfig: { client: 'prebid_js_{{version}}_3.4' } },
    server: { capabilities: ['fetch'], fetchOrigins: ['https://prebid.ad.smaato.net'], endpoint: 'https://prebid.ad.smaato.net/oapi/prebid', partConfig: { client: 'prebid_server_1.3' } },
    edge: { capabilities: ['fetch'], fetchOrigins: ['https://prebid.ad.smaato.net'], endpoint: 'https://prebid.ad.smaato.net/oapi/prebid', partConfig: { client: 'prebid_server_1.3' } },
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native'],
    channels: ['site', 'app', 'dooh'],
    floorCurrency: 'USD',
    responseFormat: 'openrtb',
    compression: 'gzip',
    bidDefaults: { ttl: 300, netRevenue: true },
    userSync: {
      iframe: { url: 'https://s.ad.smaato.net/i/?adExInit=p&redir={{redirect}}&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}', userMacro: '$UID' },
      image: { url: 'https://s.ad.smaato.net/c/?adExInit=p&redir={{redirect}}&gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}', userMacro: '$UID' },
    },
  },
} satisfies AdapterManifest<SmaatoPartConfig>;
