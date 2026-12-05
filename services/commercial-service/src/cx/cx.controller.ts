import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { UuidPipe } from '../common/uuid.pipe.js';
import { CxInsightsService } from './cx-insights.service.js';
import { CxOperationsService } from './cx-operations.service.js';
import {
  ChurnRiskQueryDto,
  CreateOnboardingDto,
  CreateSurveyDto,
  CreateTicketDto,
  HealthQueryDto,
  OnboardingQueryDto,
  RenewalQueryDto,
  SatisfactionQueryDto,
  SurveyQueryDto,
  TicketQueryDto,
  UpdateStepDto,
  UpdateTicketDto,
} from './cx.dto.js';

@ApiTags('Customer Experience')
@ApiBearerAuth()
@Controller()
export class CxController {
  constructor(
    private readonly insights: CxInsightsService,
    private readonly ops: CxOperationsService,
  ) {}

  @Get('cx/health-scores')
  @Roles(...Perm.CX_READ)
  healthScores(@CurrentUser() user: Principal, @Query() q: HealthQueryDto) {
    return this.insights.healthScores(user, q);
  }

  @Get('customers/:id/health')
  @Roles(...Perm.CX_READ)
  customerHealth(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.insights.customerHealth(user, id);
  }

  @Get('cx/churn-risk')
  @Roles(...Perm.CX_READ)
  churnRisk(@CurrentUser() user: Principal, @Query() q: ChurnRiskQueryDto) {
    return this.insights.churnRisk(user, q);
  }

  @Get('cx/renewals')
  @Roles(...Perm.CX_READ)
  renewals(@CurrentUser() user: Principal, @Query() q: RenewalQueryDto) {
    return this.insights.renewals(user, q.withinDays ?? 120);
  }

  @Post('cx/renewals/:contractId/opportunity')
  @Roles('ADMIN', 'SALES_MANAGER', 'CUSTOMER_SUCCESS')
  createRenewal(@CurrentUser() user: Principal, @Param('contractId', UuidPipe) contractId: string) {
    return this.insights.createRenewalOpportunity(user, contractId);
  }

  @Get('cx/tickets')
  @Roles(...Perm.CX_READ)
  tickets(@CurrentUser() user: Principal, @Query() q: TicketQueryDto) {
    return this.ops.tickets(user, q);
  }

  @Get('cx/tickets/sla-summary')
  @Roles(...Perm.CX_READ)
  slaSummary(@CurrentUser() user: Principal) {
    return this.ops.slaSummary(user);
  }

  @Post('cx/tickets')
  @Roles(...Perm.CX_WRITE)
  createTicket(@CurrentUser() user: Principal, @Body() dto: CreateTicketDto) {
    return this.ops.createTicket(user, dto);
  }

  @Patch('cx/tickets/:id')
  @Roles(...Perm.CX_WRITE)
  updateTicket(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: UpdateTicketDto) {
    return this.ops.updateTicket(user, id, dto);
  }

  @Get('cx/surveys')
  @Roles(...Perm.CX_READ)
  surveys(@CurrentUser() user: Principal, @Query() q: SurveyQueryDto) {
    return this.ops.surveys(user, q);
  }

  @Post('cx/surveys')
  @Roles(...Perm.CX_WRITE)
  createSurvey(@CurrentUser() user: Principal, @Body() dto: CreateSurveyDto) {
    return this.ops.createSurvey(user, dto);
  }

  @Get('cx/satisfaction')
  @Roles(...Perm.CX_READ)
  satisfaction(@CurrentUser() user: Principal, @Query() q: SatisfactionQueryDto) {
    return this.ops.satisfaction(user, q);
  }

  @Get('cx/onboardings')
  @Roles(...Perm.CX_READ)
  onboardings(@CurrentUser() user: Principal, @Query() q: OnboardingQueryDto) {
    return this.ops.onboardings(user, q);
  }

  @Get('cx/onboardings/:id')
  @Roles(...Perm.CX_READ)
  onboarding(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.ops.onboarding(user, id);
  }

  @Post('cx/onboardings')
  @Roles(...Perm.CX_WRITE)
  createOnboarding(@CurrentUser() user: Principal, @Body() dto: CreateOnboardingDto) {
    return this.ops.createOnboarding(user, dto);
  }

  @Patch('cx/onboardings/:id/steps/:code')
  @Roles(...Perm.CX_WRITE)
  updateStep(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Param('code') code: string, @Body() dto: UpdateStepDto) {
    return this.ops.updateStep(user, id, code, dto);
  }
}
