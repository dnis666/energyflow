import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { CNPJ_PATTERN, SEGMENTS, SIZES, SUBMARKETS } from '../common/dto.js';
import { PageQueryDto } from '../common/pagination.js';

export const CUSTOMER_STATUSES = ['PROSPECT', 'ACTIVE', 'CHURNED'] as const;
export const TIMELINE_CATEGORIES = ['CRM', 'FINANCIAL', 'ENERGY', 'CX'] as const;

export class CreateCustomerDto {
  @IsString() @Length(2, 200) legalName: string;
  @IsOptional() @IsString() @Length(2, 200) tradeName?: string;
  @Matches(CNPJ_PATTERN) cnpj: string;
  @IsIn(SEGMENTS) segment: string;
  @IsIn(SIZES) size: string;
  @IsString() @Length(2, 2) state: string;
  @IsIn(SUBMARKETS) submarket: string;
  @IsOptional() @IsIn(CUSTOMER_STATUSES) status?: string;
  @IsOptional() @IsUUID() accountManagerId?: string;
}

export class UpdateCustomerDto {
  @IsInt() @Min(0) version: number;
  @IsOptional() @IsString() @Length(2, 200) legalName?: string;
  @IsOptional() @IsString() @Length(2, 200) tradeName?: string;
  @IsOptional() @IsIn(SEGMENTS) segment?: string;
  @IsOptional() @IsIn(SIZES) size?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  @IsOptional() @IsIn(SUBMARKETS) submarket?: string;
  @IsOptional() @IsIn(CUSTOMER_STATUSES) status?: string;
}

export class ReassignCustomerDto {
  @IsUUID() accountManagerId: string;
}

export class CustomerQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(SEGMENTS) segment?: string;
  /** Company size filter (MEDIO, GRANDE, CORPORATIVO) */
  @IsOptional() @IsIn(SIZES) companySize?: string;
  @IsOptional() @IsIn(SUBMARKETS) submarket?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  @IsOptional() @IsIn(CUSTOMER_STATUSES) status?: string;
  @IsOptional() @IsUUID() accountManagerId?: string;
  /** Search legal/trade name or CNPJ */
  @IsOptional() @IsString() @Length(1, 100) q?: string;
}

export class ContactDto {
  @IsString() @Length(2, 120) name: string;
  @IsOptional() @IsString() @Length(2, 120) role?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(8, 30) phone?: string;
  @IsOptional() @IsBoolean() primary?: boolean;
}

export class UpdateContactDto {
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @IsString() @Length(2, 120) role?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(8, 30) phone?: string;
  @IsOptional() @IsBoolean() primary?: boolean;
}

export class TimelineQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(TIMELINE_CATEGORIES) category?: (typeof TIMELINE_CATEGORIES)[number];
}
