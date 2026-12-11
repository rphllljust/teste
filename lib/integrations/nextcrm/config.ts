/** Exact deployment-specific NextCRM endpoints; never derive HMAC destinations from requests. */
import type { NextcrmBridgeConfig } from './nextcrm-http-document-verifier.ts';

export const NEXTCRM_PRODUCTION_BRIDGE_ORIGIN = 'https://nextcrm-bridge-gateway-production.up.railway.app';
export const NEXTCRM_STAGING_PRIVATE_ORIGIN = 'http://nextcrm-web.railway.internal:3000';
export const NEXTCRM_HML28_PRIVATE_ORIGIN = 'http://nextcrm-gateway-hml.railway.internal:8080';

const INSTANCE = /^[A-Za-z0-9_-]{3,128}$/;
const HEX_KEY = /^[a-f0-9]{64,128}$/;
export function getNextcrmInstanceKey(): string {
  return process.env.CISNE_NEXTCRM_INSTANCE_KEY?.trim() ?? '';
}

/** Throws before any request is sent if the environment or origin is unsafe. */
export function getNextcrmBridgeConfig(): NextcrmBridgeConfig {
  const environment = process.env.RAILWAY_ENVIRONMENT_NAME;
  const expected = environment === 'production'
    ? NEXTCRM_PRODUCTION_BRIDGE_ORIGIN
    : environment === 'staging'
      ? NEXTCRM_STAGING_PRIVATE_ORIGIN
      : environment === 'homologation'
        ? NEXTCRM_HML28_PRIVATE_ORIGIN
      : process.env.NODE_ENV === 'test'
        ? (process.env.CISNE_NEXTCRM_BASE_URL || 'http://127.0.0.1:5555') : undefined;
  const configured = process.env.CISNE_NEXTCRM_BASE_URL ??
    (environment === 'staging' ? NEXTCRM_STAGING_PRIVATE_ORIGIN :
      environment === 'homologation' ? NEXTCRM_HML28_PRIVATE_ORIGIN :
      !environment && process.env.NODE_ENV === 'test' ? 'http://127.0.0.1:5555' : '');
  const instanceKey = getNextcrmInstanceKey();
  const secret = process.env.CISNE_NEXTCRM_BRIDGE_SECRET ?? '';
  if (!expected || !configured || configured !== expected ||
      !INSTANCE.test(instanceKey) || !HEX_KEY.test(secret)) {
    throw new Error('NEXTCRM_BRIDGE_CONFIGURATION_INVALID');
  }
  return { baseUrl: configured, secret, instanceKey, timeoutMs: 3000 };
}
