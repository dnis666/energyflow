import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Role } from '../../src/auth/principal.js';
import { newId } from '../../src/common/ids.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { ENV_FILE, type ItEnv } from './env-file.js';

export const ISSUER = 'http://it.local/realms/energyflow';
export const AUDIENCE = 'energyflow-api';

export interface TestUser {
  id: string;
  orgId: string;
  username: string;
  roles: Role[];
}

export interface TestContext {
  app: INestApplication;
  baseUrl: string;
  prisma: PrismaService;
  env: ItEnv;
  token(user: TestUser): Promise<string>;
  request(method: string, path: string, user: TestUser | null, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any; headers: Headers }>;
  close(): Promise<void>;
}

export async function startTestApp(): Promise<TestContext> {
  const env = JSON.parse(readFileSync(ENV_FILE, 'utf8')) as ItEnv;
  Object.assign(process.env, env, {
    OIDC_ISSUER: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OTEL_SDK_DISABLED: 'true',
    LOG_LEVEL: 'warn',
    OUTBOX_POLL_MS: '200',
    KAFKA_GROUP_ID: `commercial-it-${newId().slice(0, 8)}`,
    RATE_LIMIT_PER_MINUTE: '100000',
  });

  // Jest's ESM runtime cannot require() an ESM module that is still linking (CJS @nestjs/throttler →
  // ESM @nestjs/common), so Nest is fully evaluated first and the app graph is imported dynamically.
  await import('@nestjs/common');
  await import('@nestjs/core');
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../../src/app.module.js');
  const { JWKS_KEY_RESOLVER } = await import('../../src/auth/jwt-verifier.js');
  const { configureApp } = await import('../../src/bootstrap.js');
  const { PrismaService } = await import('../../src/prisma/prisma.service.js');

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'it', alg: 'RS256', use: 'sig' };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JWKS_KEY_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, { openApi: false });
  await app.listen(0, '127.0.0.1');
  const baseUrl = `${(await app.getUrl()).replace('[::1]', '127.0.0.1')}/api/v1/commercial`;

  const token = (u: TestUser) =>
    new SignJWT({ org_id: u.orgId, preferred_username: u.username, realm_access: { roles: u.roles } })
      .setProtectedHeader({ alg: 'RS256', kid: 'it' })
      .setSubject(u.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

  return {
    app,
    baseUrl,
    prisma: app.get(PrismaService),
    env,
    token,
    async request(method, path, user, body, headers = {}) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(user ? { Authorization: `Bearer ${await token(user)}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
    },
    close: () => app.close(),
  };
}

/** Creates an organization with a manager, two reps, an admin and one customer, using the unscoped client. */
export async function createOrg(prisma: PrismaService, label: string) {
  const orgId = newId();
  const user = (username: string, roles: Role[]): TestUser => ({ id: newId(), orgId, username: `${username}.${label}`, roles });
  const manager = user('gerente', ['SALES_MANAGER']);
  const rep1 = user('rep1', ['SALES_REPRESENTATIVE']);
  const rep2 = user('rep2', ['SALES_REPRESENTATIVE']);
  const admin = user('admin', ['ADMIN']);
  await prisma.organization.create({ data: { id: orgId, name: `Org ${label}`, slug: `org-${label}-${orgId.slice(0, 6)}` } });
  for (const u of [manager, rep1, rep2, admin]) {
    await prisma.userProjection.create({ data: { id: u.id, orgId, username: u.username, name: u.username, roles: u.roles, source: 'test' } });
  }
  for (const u of [manager, rep1, rep2]) {
    await prisma.salesRep.create({ data: { id: u.id, orgId, name: u.username, email: `${u.username}@example.test`, role: u.roles[0] } });
  }
  const customerId = newId();
  await prisma.customer.create({
    data: { id: customerId, orgId, legalName: `Cliente ${label} Ltda`, cnpj: '11222333000181', segment: 'INDUSTRIA', size: 'MEDIA', state: 'SP', submarket: 'SE', accountManagerId: rep1.id },
  });
  return { orgId, manager, rep1, rep2, admin, customerId };
}
