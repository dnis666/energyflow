import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { tenantExtension } from './tenant-extension.js';

const build = (prisma: PrismaService, orgId: string) => prisma.$extends(tenantExtension(orgId));
export type TenantDb = ReturnType<typeof build>;
export type TenantTx = Parameters<Parameters<TenantDb['$transaction']>[0]>[0];

/**
 * Entry point for all request-scoped data access: the returned client injects `org_id`
 * into every query/mutation, so a forgotten filter cannot leak another tenant's rows.
 */
@Injectable()
export class TenantPrisma {
  private readonly cache = new Map<string, TenantDb>();

  constructor(private readonly prisma: PrismaService) {}

  forOrg(orgId: string): TenantDb {
    let db = this.cache.get(orgId);
    if (!db) {
      db = build(this.prisma, orgId);
      if (this.cache.size > 1000) this.cache.clear();
      this.cache.set(orgId, db);
    }
    return db;
  }
}
