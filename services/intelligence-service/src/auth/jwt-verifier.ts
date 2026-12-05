import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { ROLES, type Principal, type Role } from './principal.js';

export const JWKS_KEY_RESOLVER = Symbol('JWKS_KEY_RESOLVER');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidTokenError extends Error {}

export const remoteJwksFactory = (config: AppConfig): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(config.oidcJwksUri), { cooldownDuration: 30_000, cacheMaxAge: 600_000 });

@Injectable()
export class JwtVerifier {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JWKS_KEY_RESOLVER) private readonly keys: JWTVerifyGetKey,
  ) {}

  async verify(token: string): Promise<Principal> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        issuer: this.config.oidcIssuer,
        audience: this.config.oidcAudience,
        algorithms: ['RS256', 'RS384', 'RS512', 'ES256', 'PS256'],
        clockTolerance: 5,
      }));
    } catch (e) {
      if (e instanceof errors.JOSEError) throw new InvalidTokenError(e.code);
      console.error('DEBUG', e);
      throw e;
    }
    return toPrincipal(payload);
  }
}

export function toPrincipal(payload: JWTPayload): Principal {
  const orgId = payload['org_id'];
  if (typeof orgId !== 'string' || !UUID.test(orgId)) throw new InvalidTokenError('missing org_id');
  const userId = payload.sub ?? (payload['preferred_username'] as string | undefined);
  if (!userId) throw new InvalidTokenError('missing sub');
  const realmRoles = (payload['realm_access'] as { roles?: unknown } | undefined)?.roles;
  const roles = (Array.isArray(realmRoles) ? realmRoles : []).filter((r): r is Role => (ROLES as readonly string[]).includes(r as string));
  return {
    userId,
    orgId,
    username: (payload['preferred_username'] as string | undefined) ?? userId,
    name: payload['name'] as string | undefined,
    roles,
  };
}
