import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ENERGY_PATTERN, MONEY_PATTERN } from '../common/decimal.js';
import { PageQueryDto } from '../common/pagination.js';
import { STAGES } from './stages.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class ProposalDto {
  /** MWh per month, decimal string */
  @IsOptional() @Matches(ENERGY_PATTERN) monthlyVolumeMwh?: string;
  /** BRL per MWh, decimal string */
  @IsOptional() @Matches(MONEY_PATTERN) proposedPriceBrlMwh?: string;
  @IsOptional() @IsInt() @Min(1) @Max(240) termMonths?: number;
  /** Supply start date YYYY-MM-DD */
  @IsOptional() @Matches(DATE_ONLY) startDate?: string;
}

export class MoveOpportunityDto {
  @IsIn(STAGES) toStage: (typeof STAGES)[number];
  /** Zero-based index inside the target column */
  @IsInt() @Min(0) position: number;
  /** Version the client saw (optimistic concurrency) */
  @IsInt() @Min(0) version: number;
  /** Required when toStage = LOST */
  @IsOptional() @IsString() @Length(3, 500) lostReason?: string;
  /** Proposal values; required (merged with stored values) when toStage = CONTRACT_SIGNED */
  @IsOptional() @ValidateNested() @Type(() => ProposalDto) proposal?: ProposalDto;
}

export class CreateOpportunityDto extends ProposalDto {
  @IsString() @Length(3, 200) title: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsIn(['NEW_LEAD', 'QUALIFIED_LEAD']) stage?: 'NEW_LEAD' | 'QUALIFIED_LEAD';
  @IsOptional() @IsUUID() ownerId?: string;
}

export class UpdateOpportunityDto extends ProposalDto {
  @IsInt() @Min(0) version: number;
  @IsOptional() @IsString() @Length(3, 200) title?: string;
  @IsOptional() @IsUUID() customerId?: string;
}

export class OpportunityQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(STAGES) stage?: (typeof STAGES)[number];
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() @Length(1, 100) q?: string;
}

export class BoardQueryDto {
  @IsOptional() @IsUUID() ownerId?: string;
  /** Max cards returned per column (default 100) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limitPerStage?: number;
  @IsOptional() @IsString() @Length(1, 100) q?: string;
}

export class PeriodQueryDto {
  /** Inclusive start date YYYY-MM-DD (default: 12 months before `to`) */
  @IsOptional() @IsDateString() from?: string;
  /** Inclusive end date YYYY-MM-DD (default: end of previous month) */
  @IsOptional() @IsDateString() to?: string;
}
