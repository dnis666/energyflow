import { newId } from '../common/ids.js';
import type { TenantTx } from '../prisma/tenant-prisma.service.js';

export const ONBOARDING_STEPS = ['DOCUMENTACAO', 'ANALISE_DE_CREDITO', 'MIGRACAO_ACL', 'MODELAGEM_CCEE', 'ATIVACAO'] as const;
export const STEP_STATUSES = ['PENDING', 'IN_PROGRESS', 'DONE', 'SKIPPED'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export function onboardingStatusFromSteps(steps: { status: string }[]): 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' {
  if (steps.every((s) => s.status === 'DONE' || s.status === 'SKIPPED')) return 'COMPLETED';
  if (steps.every((s) => s.status === 'PENDING')) return 'NOT_STARTED';
  return 'IN_PROGRESS';
}

export async function createOnboarding(tx: TenantTx, orgId: string, customerId: string, contractId: string | null, startedAt: Date) {
  const id = newId();
  await tx.onboarding.create({ data: { id, orgId, customerId, contractId, status: 'IN_PROGRESS', startedAt } });
  await tx.onboardingStep.createMany({
    data: ONBOARDING_STEPS.map((code, i) => ({ id: newId(), orgId, onboardingId: id, code, sequence: i + 1, status: i === 0 ? 'IN_PROGRESS' : 'PENDING' })),
  });
  return id;
}
