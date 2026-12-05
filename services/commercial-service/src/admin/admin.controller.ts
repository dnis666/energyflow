import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import { ROLES, type Principal } from '../auth/principal.js';
import { PageQueryDto, pageRequest, toPage } from '../common/pagination.js';
import { notFound } from '../common/problem.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';

const TIMEZONES = Intl.supportedValuesOf('timeZone');

export class UpdateOrganizationDto {
  @IsOptional() @IsString() @Length(2, 200) name?: string;
  /** IANA timezone, e.g. America/Sao_Paulo */
  @IsOptional() @IsIn(TIMEZONES) timezone?: string;
  /** LGPD-oriented retention for personal data (days, 30-3650) */
  @IsOptional() @IsInt() @Min(30) @Max(3650) dataRetentionDays?: number;
}

export class UserQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(ROLES) role?: string;
  @IsOptional() @IsString() @Length(1, 100) q?: string;
}

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly tenant: TenantPrisma) {}

  private async org(orgId: string) {
    const o = await this.tenant.forOrg(orgId).organization.findFirst({});
    if (!o) throw notFound('Organization');
    return { id: o.id, name: o.name, slug: o.slug, cnpj: o.cnpj, timezone: o.timezone, dataRetentionDays: o.dataRetentionDays, createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString() };
  }

  /** Current tenant (from the token's org_id). */
  @Get('organization')
  @Roles(...Perm.ADMIN_READ)
  get(@CurrentUser() user: Principal) {
    return this.org(user.orgId);
  }

  @Patch('organization')
  @Roles(...Perm.ADMIN_WRITE)
  async update(@CurrentUser() user: Principal, @Body() dto: UpdateOrganizationDto) {
    await this.org(user.orgId);
    await this.tenant.forOrg(user.orgId).organization.updateMany({ data: dto });
    return this.org(user.orgId);
  }

  /** Read-only projection of Keycloak-managed users (demo users + sales reps). */
  @Get('users')
  @Roles(...Perm.ADMIN_READ)
  async users(@CurrentUser() user: Principal, @Query() q: UserQueryDto) {
    const req = pageRequest(q, ['name', 'username'], 'name,asc');
    const where: Record<string, unknown> = {};
    if (q.role) where.roles = { has: q.role };
    if (q.q) where.OR = [{ name: { contains: q.q, mode: 'insensitive' } }, { username: { contains: q.q, mode: 'insensitive' } }];
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.userProjection.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.userProjection.count({ where })]);
    return toPage(
      rows.map((u) => ({ id: u.id, username: u.username, name: u.name, email: u.email, roles: u.roles, source: u.source, active: u.active, managedBy: 'KEYCLOAK' })),
      total,
      req,
    );
  }
}
