import type { FullConfig } from '@playwright/test';

/** Fails fast (as a skip signal for specs) when Keycloak is not reachable, instead of timing out per test. */
export default async function globalSetup(_config: FullConfig): Promise<void> {
  const issuer = process.env.EF_OIDC_ISSUER ?? 'http://localhost:8180/realms/energyflow';
  try {
    const res = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000) });
    process.env.EF_KEYCLOAK_UP = res.ok ? '1' : '0';
  } catch {
    process.env.EF_KEYCLOAK_UP = '0';
  }
  const gateway = process.env.EF_API_CHECK_URL ?? 'http://localhost:4300/api/v1/financial/health';
  void gateway;
}
