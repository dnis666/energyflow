import { createHash } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, type JWTVerifyGetKey } from 'jose';

export const ISSUER = 'http://localhost:8180/realms/energyflow';
export const ORG_A = '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001';
export const ORG_B = '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0002';

/** Stable UUID-shaped subject per username, mirroring Keycloak's `sub` claim. */
export function subOf(user: string): string {
  const h = createHash('sha256').update(user).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface TokenFactory {
  jwks: JWTVerifyGetKey;
  token(user: string, roles: string[], orgId?: string, opts?: { issuer?: string; audience?: string; expired?: boolean; withoutSub?: boolean }): Promise<string>;
}

export async function tokenFactory(): Promise<TokenFactory> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  return {
    jwks,
    token: async (user, roles, orgId = ORG_A, opts = {}) => {
      const now = Math.floor(Date.now() / 1000);
      const jwt = new SignJWT({ org_id: orgId, realm_access: { roles }, preferred_username: user, name: user }).setProtectedHeader({ alg: 'RS256', kid: 'test' });
      if (!opts.withoutSub) jwt.setSubject(subOf(user));
      return jwt
        .setIssuer(opts.issuer ?? ISSUER)
        .setAudience(opts.audience ?? 'energyflow-api')
        .setIssuedAt(now - 60)
        .setExpirationTime(opts.expired ? now - 30 : now + 600)
        .sign(privateKey);
    },
  };
}
