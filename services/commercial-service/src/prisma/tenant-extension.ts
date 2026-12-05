import { Prisma } from '../generated/prisma/client.js';

/**
 * Column that carries the tenant for each model. `null` = global table (no tenant scoping).
 * Every model must be listed so a new model cannot silently bypass tenant isolation.
 */
export const TENANT_FIELD: Record<Prisma.ModelName, 'orgId' | 'id' | null> = {
  Organization: 'id',
  UserProjection: 'orgId',
  SalesRep: 'orgId',
  Customer: 'orgId',
  Contact: 'orgId',
  ConsumerUnit: 'orgId',
  ContractProjection: 'orgId',
  Lead: 'orgId',
  Opportunity: 'orgId',
  OpportunityStageHistory: 'orgId',
  Activity: 'orgId',
  TimelineEvent: 'orgId',
  InvoiceProjection: 'orgId',
  FinancialSnapshot: 'orgId',
  SupportTicket: 'orgId',
  SatisfactionSurvey: 'orgId',
  Onboarding: 'orgId',
  OnboardingStep: 'orgId',
  MarketingSpend: 'orgId',
  OutboxEvent: 'orgId',
  ProcessedEvent: null,
  PersonalDataAccessLog: 'orgId',
};

const FILTERED = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany',
]);

export function scopeArgs(field: 'orgId' | 'id', orgId: string, operation: string, args: any): any {
  const a = { ...(args ?? {}) };
  if (FILTERED.has(operation)) {
    a.where = { ...(a.where ?? {}), [field]: orgId };
  } else if (operation === 'create') {
    a.data = { ...(a.data ?? {}), [field]: orgId };
  } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
    a.data = (Array.isArray(a.data) ? a.data : [a.data]).map((d: object) => ({ ...d, [field]: orgId }));
  } else if (operation === 'upsert') {
    a.where = { ...(a.where ?? {}), [field]: orgId };
    a.create = { ...(a.create ?? {}), [field]: orgId };
  }
  return a;
}

export const tenantExtension = (orgId: string) =>
  Prisma.defineExtension({
    name: 'tenant-scope',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const field = TENANT_FIELD[model as Prisma.ModelName];
          if (field === undefined) throw new Error(`Model ${model} has no tenant scoping rule`);
          return query(field ? scopeArgs(field, orgId, operation, args) : args);
        },
      },
    },
  });
