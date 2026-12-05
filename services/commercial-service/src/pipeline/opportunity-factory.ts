import { dec, money } from '../common/decimal.js';
import { newId } from '../common/ids.js';
import type { TenantTx } from '../prisma/tenant-prisma.service.js';
import type { Stage } from './stages.js';

export function estimatedValue(volume?: string | null, price?: string | null, term?: number | null): string {
  if (!volume || !price || !term) return '0.00';
  return money(dec(volume).mul(dec(price)).mul(term));
}

export interface NewOpportunity {
  orgId: string;
  title: string;
  stage: Stage;
  ownerId: string;
  changedBy: string;
  leadId?: string | null;
  customerId?: string | null;
  monthlyVolumeMwh?: string | null;
  proposedPriceBrlMwh?: string | null;
  termMonths?: number | null;
  startDate?: Date | null;
  isRenewal?: boolean;
}

/** Inserts a card at the top of its column and records the initial stage history entry. */
export async function createOpportunityRecord(tx: TenantTx, o: NewOpportunity) {
  const id = newId();
  await tx.opportunity.updateMany({ where: { stage: o.stage }, data: { position: { increment: 1 } } });
  const created = await tx.opportunity.create({
    data: {
      id,
      orgId: o.orgId,
      title: o.title,
      stage: o.stage,
      position: 0,
      ownerId: o.ownerId,
      leadId: o.leadId ?? null,
      customerId: o.customerId ?? null,
      monthlyVolumeMwh: o.monthlyVolumeMwh ?? null,
      proposedPriceBrlMwh: o.proposedPriceBrlMwh ?? null,
      termMonths: o.termMonths ?? null,
      startDate: o.startDate ?? null,
      estimatedValueBrl: estimatedValue(o.monthlyVolumeMwh, o.proposedPriceBrlMwh, o.termMonths),
      isRenewal: o.isRenewal ?? false,
    },
  });
  await tx.opportunityStageHistory.create({ data: { id: newId(), orgId: o.orgId, opportunityId: id, fromStage: null, toStage: o.stage, changedBy: o.changedBy } });
  return created;
}
