import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { PageQueryDto } from '../common/pagination.js';
import { STEP_STATUSES } from './onboarding-steps.js';

export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'] as const;
export const TICKET_CATEGORIES = ['FATURAMENTO', 'CONTRATO', 'MEDICAO', 'CADASTRO', 'OUTROS'] as const;
export const SLA_FILTERS = ['BREACHED', 'AT_RISK', 'ON_TRACK', 'MET'] as const;
export const SURVEY_TYPES = ['NPS', 'CSAT'] as const;

export class HealthQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['HEALTHY', 'ATTENTION', 'AT_RISK']) band?: 'HEALTHY' | 'ATTENTION' | 'AT_RISK';
}

export class ChurnRiskQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['HIGH', 'MEDIUM', 'LOW']) level?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export class RenewalQueryDto {
  /** Window in days (1-365, default 120) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) withinDays?: number;
}

export class CreateTicketDto {
  @IsUUID() customerId: string;
  @IsString() @Length(3, 200) subject: string;
  @IsOptional() @IsString() @Length(1, 4000) description?: string;
  @IsIn(TICKET_CATEGORIES) category: string;
  @IsIn(TICKET_PRIORITIES) priority: (typeof TICKET_PRIORITIES)[number];
  @IsOptional() @IsUUID() assigneeId?: string;
}

export class UpdateTicketDto {
  @IsInt() @Min(0) version: number;
  @IsOptional() @IsIn(TICKET_STATUSES) status?: string;
  @IsOptional() @IsIn(TICKET_PRIORITIES) priority?: (typeof TICKET_PRIORITIES)[number];
  @IsOptional() @IsUUID() assigneeId?: string;
}

export class TicketQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(TICKET_STATUSES) status?: string;
  @IsOptional() @IsIn(TICKET_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(SLA_FILTERS) sla?: (typeof SLA_FILTERS)[number];
  @IsOptional() @IsUUID() customerId?: string;
}

export class CreateSurveyDto {
  @IsUUID() customerId: string;
  @IsIn(SURVEY_TYPES) type: string;
  /** 0-10 for both NPS and CSAT */
  @IsInt() @Min(0) @Max(10) score: number;
  @IsOptional() @IsString() @Length(1, 2000) comment?: string;
  @IsOptional() @IsDateString() answeredAt?: string;
}

export class SurveyQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsIn(SURVEY_TYPES) type?: string;
}

export class SatisfactionQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class CreateOnboardingDto {
  @IsUUID() customerId: string;
  @IsOptional() @IsUUID() contractId?: string;
}

export class UpdateStepDto {
  @IsIn(STEP_STATUSES) status: (typeof STEP_STATUSES)[number];
}

export class OnboardingQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED']) status?: string;
  @IsOptional() @IsUUID() customerId?: string;
}
