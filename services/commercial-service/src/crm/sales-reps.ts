import { unprocessable } from '../common/problem.js';
import type { TenantDb, TenantTx } from '../prisma/tenant-prisma.service.js';

export async function assertSalesRep(db: TenantDb | TenantTx, id: string): Promise<void> {
  const rep = await db.salesRep.findUnique({ where: { id } });
  if (!rep || !rep.active) throw unprocessable('invalid-owner', `Sales representative ${id} not found or inactive`, [{ field: 'ownerId', message: 'unknown or inactive sales representative' }]);
}

export async function repNames(db: TenantDb, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const reps = await db.salesRep.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(reps.map((r) => [r.id, r.name]));
}
