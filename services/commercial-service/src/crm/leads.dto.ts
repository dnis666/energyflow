import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { CNPJ_PATTERN, LEAD_SOURCES, SEGMENTS, SUBMARKETS } from '../common/dto.js';
import { ENERGY_PATTERN, MONEY_PATTERN } from '../common/decimal.js';
import { PageQueryDto } from '../common/pagination.js';

export const LEAD_STATUSES = ['NEW', 'QUALIFIED', 'DISQUALIFIED', 'CONVERTED'] as const;

export class CreateLeadDto {
  @IsString() @Length(2, 200) companyName: string;
  /** Formatted CNPJ `00.000.000/0000-00` */
  @IsOptional() @Matches(CNPJ_PATTERN) cnpj?: string;
  @IsOptional() @IsString() @Length(2, 120) contactName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(8, 30) phone?: string;
  @IsIn(LEAD_SOURCES) source: (typeof LEAD_SOURCES)[number];
  @IsOptional() @IsIn(SEGMENTS) segment?: string;
  @IsOptional() @IsIn(SUBMARKETS) submarket?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  /** Decimal string, MWh (3 decimals) */
  @IsOptional() @Matches(ENERGY_PATTERN) estimatedMonthlyMwh?: string;
  /** Decimal string, BRL */
  @IsOptional() @Matches(MONEY_PATTERN) currentDistributorBillBrl?: string;
  /** Defaults to the caller; only managers may assign to someone else. */
  @IsOptional() @IsUUID() ownerId?: string;
}

export class UpdateLeadDto {
  @IsInt() @Min(0) version: number;
  @IsOptional() @IsString() @Length(2, 200) companyName?: string;
  @IsOptional() @Matches(CNPJ_PATTERN) cnpj?: string;
  @IsOptional() @IsString() @Length(2, 120) contactName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(8, 30) phone?: string;
  @IsOptional() @IsIn(LEAD_SOURCES) source?: string;
  @IsOptional() @IsIn(SEGMENTS) segment?: string;
  @IsOptional() @IsIn(SUBMARKETS) submarket?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  @IsOptional() @Matches(ENERGY_PATTERN) estimatedMonthlyMwh?: string;
  @IsOptional() @Matches(MONEY_PATTERN) currentDistributorBillBrl?: string;
}

export class QualifyLeadDto {
  @IsInt() @Min(0) version: number;
  /** Also create an opportunity in QUALIFIED_LEAD (default true). */
  @IsOptional() @IsBoolean() createOpportunity?: boolean;
}

export class DisqualifyLeadDto {
  @IsInt() @Min(0) version: number;
  @IsString() @Length(3, 500) reason: string;
}

export class LeadQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(LEAD_STATUSES) status?: (typeof LEAD_STATUSES)[number];
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsIn(LEAD_SOURCES) source?: string;
  @IsOptional() @IsIn(SEGMENTS) segment?: string;
  @IsOptional() @IsIn(SUBMARKETS) submarket?: string;
  /** Search in company name, contact name or CNPJ */
  @IsOptional() @IsString() @Length(1, 100) q?: string;
}
