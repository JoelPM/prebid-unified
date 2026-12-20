// PROTOTYPE, throwaway. Magnite (bidder code `rubicon` in both Hosts). Two parts, two codes:
// the Browser speaks Magnite's "fastlane" GET API, the Server speaks Magnite's XAPI (OpenRTB 2.5
// with rp extensions) with HTTP basic auth.
import type { AdapterManifest } from '../contract.ts';
import params from './params.schema.json' with { type: 'json' };

/** Operator config. `xapi` is a secret: only the server part may receive it. */
export interface RubiconConfig {
  xapi?: { username: string; password: string; tracker?: string };
  /** The Operator's public URL, sent to Magnite as pbs_url. Really a Deployment fact, not per module. */
  externalUrl?: string;
}

export const manifest = {
  code: 'rubicon',
  owner: 'Magnite',
  version: '2.0.0',
  publicApi: '^1.0.0',
  kind: 'adapter',
  gvlId: 52,
  params: {
    ...params,
    properties: {
      ...params.properties,
      // Prebid.js-only params today.
      floor: { type: ['number', 'string'] },
      position: { type: 'string' },
      latLong: { type: 'array' },
      userId: { type: 'string' },
      sizes: { type: 'array' },
      referrer: { type: 'string' },
      debug: { type: 'object' },
    },
  },
  config: {
    type: 'object',
    properties: {
      xapi: { type: 'object', properties: { username: { type: 'string' }, password: { type: 'string', 'x-secret': true }, tracker: { type: 'string' } }, required: ['username', 'password'] },
      externalUrl: { type: 'string' },
    },
  },
  parts: {
    browser: {
      code: './browser.ts',
      capabilities: ['fetch'],
      fetchOrigins: ['https://fastlane.rubiconproject.com'],
      endpoint: 'https://fastlane.rubiconproject.com/a/api/fastlane.json',
      responseFormat: 'json',
    },
    server: {
      code: './server.ts',
      capabilities: ['fetch'],
      // PBS-Go's bidder-info: `https://REGION.rubiconproject.com/a/api/exchange`, the region chosen
      // by the Operator per datacenter. Listed explicitly (core-sim has no wildcard matching).
      fetchOrigins: ['https://exapi-us-east.rubiconproject.com', 'https://exapi-us-west.rubiconproject.com', 'https://exapi-apac.rubiconproject.com', 'https://exapi-eu.rubiconproject.com'],
      endpoint: 'https://exapi-us-east.rubiconproject.com/a/api/exchange',
      responseFormat: 'openrtb',
    },
  },
  adapter: {
    mediaTypes: ['banner', 'video', 'native'],
    channels: ['site', 'app'],
    floorCurrency: 'USD',
    responseFormat: 'openrtb',
    compression: 'gzip',
    bidDefaults: { ttl: 360, netRevenue: true },
    userSync: {
      // PBS-Go: "supports redirect, requires configuration" (no URL shipped). Prebid.js: eus iframe.
      iframe: { url: 'https://eus.rubiconproject.com/usync.html?gdpr={{gdpr}}&gdpr_consent={{gdpr_consent}}&us_privacy={{us_privacy}}&gpp={{gpp}}&gpp_sid={{gpp_sid}}' },
    },
  },
} satisfies AdapterManifest;
