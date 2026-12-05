import { Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import { isOwnerScoped, type Principal } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { PageQueryDto, pageRequest, toPage } from '../common/pagination.js';
import { unprocessable } from '../common/problem.js';
import type { Activity } from '../generated/prisma/client.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';

export const ACTIVITY_TYPES = ['CALL', 'EMAIL', 'MEETING', 'PROPOSAL_SENT', 'NOTE'] as const;

export class CreateActivityDto {
  @IsIn(ACTIVITY_TYPES) type: (typeof ACTIVITY_TYPES)[number];
  @IsString() @Length(2, 200) subject: string;
  @IsOptional() @IsString() @Length(1, 4000) description?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() opportunityId?: string;
  /** ISO timestamp; defaults to now */
  @IsOptional() @IsDateString() occurredAt?: string;
  @IsOptional() @IsBoolean() completed?: boolean;
}

export class ActivityQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() opportunityId?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsIn(ACTIVITY_TYPES) type?: string;
}

const view = (a: Activity) => ({
  id: a.id,
  type: a.type,
  subject: a.subject,
  description: a.description,
  customerId: a.customerId,
  leadId: a.leadId,
  opportunityId: a.opportunityId,
  ownerId: a.ownerId,
  occurredAt: a.occurredAt.toISOString(),
  completed: a.completed,
});

@Injectable()
export class ActivitiesService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly clock: Clock,
  ) {}

  async list(user: Principal, q: ActivityQueryDto) {
    const req = pageRequest(q, ['occurredAt', 'type'], 'occurredAt,desc');
    const where: Record<string, unknown> = {};
    for (const k of ['customerId', 'leadId', 'opportunityId', 'ownerId', 'type'] as const) if (q[k]) where[k] = q[k];
    if (isOwnerScoped(user)) where.ownerId = user.userId;
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.activity.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.activity.count({ where })]);
    return toPage(rows.map(view), total, req);
  }

  async create(user: Principal, dto: CreateActivityDto) {
    const db = this.tenant.forOrg(user.orgId);
    if (!dto.customerId && !dto.leadId && !dto.opportunityId) throw unprocessable('activity-target-required', 'An activity must reference a customer, lead or opportunity');
    const ownerFilter = isOwnerScoped(user) ? { ownerId: user.userId } : {};
    let customerId = dto.customerId ?? null;
    let leadId = dto.leadId ?? null;
    if (dto.opportunityId) {
      const opp = await db.opportunity.findFirst({ where: { id: dto.opportunityId, ...ownerFilter } });
      if (!opp) throw unprocessable('unknown-opportunity', 'Opportunity not found', [{ field: 'opportunityId', message: 'not found' }]);
      customerId ??= opp.customerId;
      leadId ??= opp.leadId;
    }
    if (dto.leadId && !(await db.lead.count({ where: { id: dto.leadId, ...ownerFilter } }))) throw unprocessable('unknown-lead', 'Lead not found', [{ field: 'leadId', message: 'not found' }]);
    if (customerId && !(await db.customer.count({ where: { id: customerId } }))) throw unprocessable('unknown-customer', 'Customer not found', [{ field: 'customerId', message: 'not found' }]);
    const a = await db.activity.create({
      data: {
        id: newId(),
        orgId: user.orgId,
        type: dto.type,
        subject: dto.subject,
        description: dto.description,
        customerId,
        leadId,
        opportunityId: dto.opportunityId ?? null,
        ownerId: user.userId,
        occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : this.clock.now(),
        completed: dto.completed ?? true,
      },
    });
    return view(a);
  }
}

@ApiTags('CRM - Activities')
@ApiBearerAuth()
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get()
  @Roles(...Perm.PIPELINE_READ)
  list(@CurrentUser() user: Principal, @Query() q: ActivityQueryDto) {
    return this.activities.list(user, q);
  }

  @Post()
  @Roles(...Perm.ACTIVITY_WRITE)
  create(@CurrentUser() user: Principal, @Body() dto: CreateActivityDto) {
    return this.activities.create(user, dto);
  }
}
