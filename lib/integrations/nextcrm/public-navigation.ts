/**
 * Public navigation is never an SSO assertion or an authorization token.
 * Every origin is an exact audited HTTPS endpoint per environment.
 * The server route additionally requires an authenticated, approved CRM identity.
 */
export const NEXTCRM_STAGING_ORIGIN = "https://nextcrm-gateway-staging.up.railway.app";
export const NEXTCRM_STAGING_ENTRY = NEXTCRM_STAGING_ORIGIN + "/en";
export const NEXTCRM_PRODUCTION_ORIGIN = "https://nextcrm-gateway-production.up.railway.app";
export const NEXTCRM_PRODUCTION_ENTRY = NEXTCRM_PRODUCTION_ORIGIN + "/en";

export function resolveNextcrmNavigationHref(
  railwayEnvironmentName: string | undefined,
  configuredPublicOrigin: string | undefined,
): string | null {
  const expected = railwayEnvironmentName === "production"
    ? NEXTCRM_PRODUCTION_ORIGIN
    : railwayEnvironmentName === "staging"
      ? NEXTCRM_STAGING_ORIGIN : null;
  if (!expected || configuredPublicOrigin !== expected) return null;
  return expected + "/en";
}
