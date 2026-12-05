import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import { hasAnyRole, type Principal, type Role } from '../auth/principal.js';
import { PageQueryDto } from '../common/pagination.js';
import { conflict, forbidden, notFound, ProblemException } from '../common/problem.js';
import { STORE, type IntelligenceStore, type SuggestedActionRecord } from '../store/store.js';

export class ActionQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export class DecisionDto {
  /** Reason recorded with the decision */
  @IsOptional() @IsString() @Length(1, 1000)
  note?: string;
}

const view = (a: SuggestedActionRecord) => ({
  ...a,
  requiresApproval: true,
  executionNote: 'Aprovar registra apenas a decisão humana; nenhuma operação financeira, contábil ou contratual é executada por este serviço.',
});

/**
 * Human-in-the-loop for assistant proposals. The assistant can only create PENDING proposals;
 * approving or rejecting records who decided and why. Nothing is executed: the responsible person
 * performs the action in the owning service (financial, trading or commercial) under its own controls.
 */
@ApiTags('Suggested actions')
@ApiBearerAuth()
@Controller('api/v1/intelligence/suggested-actions')
export class ActionsController {
  constructor(@Inject(STORE) private readonly store: IntelligenceStore) {}

  @Get()
  @Roles(...Perm.ACTIONS_READ)
  @ApiOperation({ summary: 'Proposals of the organization (filter by status)' })
  async list(@CurrentUser() user: Principal, @Query() q: ActionQueryDto) {
    const page = q.page ?? 0;
    const size = q.size ?? 20;
    const res = await this.store.listActions(user.orgId, { status: q.status }, page * size, size);
    return { items: res.items.map(view), page, size, total: res.total };
  }

  @Get(':id')
  @Roles(...Perm.ACTIONS_READ)
  async get(@CurrentUser() user: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const a = await this.store.findAction(user.orgId, id);
    if (!a) throw notFound('suggested action', id);
    return view(a);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'SALES_MANAGER', 'CUSTOMER_SUCCESS')
  @ApiOperation({ summary: 'Record a human approval (does NOT execute anything); approver must hold one of approverRoles and differ from the requester' })
  approve(@CurrentUser() user: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: DecisionDto) {
    return this.decide(user, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'SALES_MANAGER', 'CUSTOMER_SUCCESS')
  @ApiOperation({ summary: 'Record a human rejection' })
  reject(@CurrentUser() user: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: DecisionDto) {
    return this.decide(user, id, 'REJECTED', body.note);
  }

  private async decide(user: Principal, id: string, status: 'APPROVED' | 'REJECTED', note?: string) {
    const a = await this.store.findAction(user.orgId, id);
    if (!a) throw notFound('suggested action', id);
    if (!hasAnyRole(user, a.approverRoles as Role[])) throw forbidden(`Only ${a.approverRoles.join(', ')} can decide on ${a.type}`);
    if (a.createdBy === user.userId) {
      throw new ProblemException(HttpStatus.FORBIDDEN, 'four-eyes', 'Forbidden', 'The user who asked the question cannot decide on the proposal it generated');
    }
    if (a.status !== 'PENDING') throw conflict('already-decided', `Suggested action is already ${a.status}`, { currentStatus: a.status });
    const updated = await this.store.decideAction(user.orgId, id, a.version, { status, decidedBy: user.userId, note: note ?? null });
    if (!updated) throw conflict('already-decided', 'Suggested action was decided concurrently');
    return view(updated);
  }
}
