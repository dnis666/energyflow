import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { PageQueryDto, pageRequest, toPage } from '../common/pagination.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin/personal-data-access-log')
export class AuditController {
  constructor(private readonly tenant: TenantPrisma) {}

  @Get()
  @Roles(...Perm.AUDIT_READ)
  async list(@CurrentUser() user: Principal, @Query() q: PageQueryDto) {
    const req = pageRequest(q, ['accessedAt'], 'accessedAt,desc');
    const db = this.tenant.forOrg(user.orgId);
    const [items, total] = await Promise.all([
      db.personalDataAccessLog.findMany({ skip: req.skip, take: req.take, orderBy: req.orderBy }),
      db.personalDataAccessLog.count(),
    ]);
    return toPage(
      items.map((i) => ({ ...i, accessedAt: i.accessedAt.toISOString() })),
      total,
      req,
    );
  }
}
