import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { dec, money, ZERO } from '../common/decimal.js';
import { OPEN_STAGES, STAGE_PROBABILITY } from '../pipeline/stages.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';

@ApiTags('CRM - Sales representatives')
@ApiBearerAuth()
@Controller('sales-reps')
export class SalesRepsController {
  constructor(private readonly tenant: TenantPrisma) {}

  /** Sales representatives with open pipeline per owner. */
  @Get()
  @Roles(...Perm.PIPELINE_READ)
  async list(@CurrentUser() user: Principal) {
    const db = this.tenant.forOrg(user.orgId);
    const [reps, open, leads] = await Promise.all([
      db.salesRep.findMany({ orderBy: { name: 'asc' } }),
      db.opportunity.groupBy({ by: ['ownerId', 'stage'], where: { stage: { in: [...OPEN_STAGES] } }, _count: { _all: true }, _sum: { estimatedValueBrl: true } }),
      db.lead.groupBy({ by: ['ownerId'], where: { status: { in: ['NEW', 'QUALIFIED'] } }, _count: { _all: true } }),
    ]);
    return reps.map((r) => {
      const mine = open.filter((o) => o.ownerId === r.id);
      return {
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        active: r.active,
        openLeads: leads.find((l) => l.ownerId === r.id)?._count._all ?? 0,
        openOpportunities: mine.reduce((s, o) => s + o._count._all, 0),
        pipelineValueBrl: money(mine.reduce((s, o) => s.plus(dec(o._sum.estimatedValueBrl)), ZERO)),
        weightedPipelineValueBrl: money(mine.reduce((s, o) => s.plus(dec(o._sum.estimatedValueBrl).mul(STAGE_PROBABILITY[o.stage]).div(100)), ZERO)),
      };
    });
  }
}
