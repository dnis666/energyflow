import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ACTION_TYPES, INTENTS, SEVERITIES } from './answer.js';

export class AskContextDto {
  /** Competence month to analyse (`YYYY-MM`), overrides what the question says */
  @IsOptional() @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  competence?: string;

  /** Number of items to list (1-50) */
  @IsOptional() @IsInt() @Min(1) @Max(50)
  limit?: number;
}

export class AskDto {
  /** Question in Portuguese, e.g. "Quais faturas exigem atenção imediata?" */
  @IsString() @Length(2, 1000)
  question: string;

  /** Continue an existing conversation (must belong to the caller) */
  @IsOptional() @IsUUID()
  conversationId?: string;

  @IsOptional() @ValidateNested() @Type(() => AskContextDto)
  context?: AskContextDto;
}

export class FindingDto {
  @ApiProperty() title: string;
  @ApiProperty() detail: string;
  @ApiProperty({ enum: SEVERITIES }) severity: string;
}

export class SourceDto {
  @ApiProperty({ example: 'financial-service' }) service: string;
  @ApiProperty({ example: 'GET /api/v1/financial/invoices?status=OVERDUE' }) endpoint: string;
  @ApiProperty() retrievedAt: string;
  @ApiProperty({ type: [String] }) recordIds: string[];
}

export class SuggestedActionDto {
  @ApiProperty({ enum: ACTION_TYPES }) type: string;
  @ApiProperty() description: string;
  @ApiProperty({ enum: [true] }) requiresApproval: boolean;
  @ApiPropertyOptional({ description: 'Proposal id (stored as PENDING)' }) id?: string;
  @ApiPropertyOptional({ enum: ['PENDING'] }) status?: string;
  @ApiPropertyOptional({ example: { kind: 'invoice', id: 'uuid' } }) target?: { kind: string; id: string };
}

export class UsageDto {
  @ApiProperty({ example: 'local' }) provider: string;
  @ApiProperty({ example: 'deterministic-v1' }) model: string;
  @ApiProperty() promptTokens: number;
  @ApiProperty() completionTokens: number;
  @ApiProperty({ example: '0.000000', description: 'Estimated cost (USD, string decimal) from the configured price table' }) costUsd: string;
}

export class AnswerDto {
  @ApiProperty() answer: string;
  @ApiProperty({ enum: INTENTS }) intent: string;
  @ApiProperty({ minimum: 0, maximum: 1 }) confidence: number;
  @ApiProperty({ type: [FindingDto] }) findings: FindingDto[];
  @ApiProperty({ description: 'Table and/or series built from tool results (string decimals)', example: { table: { columns: ['customerName'], rows: [['Cliente']] } } })
  data: Record<string, unknown>;
  @ApiProperty({ type: [SourceDto] }) sources: SourceDto[];
  @ApiProperty({ type: [SuggestedActionDto] }) suggestedActions: SuggestedActionDto[];
  @ApiProperty({ type: UsageDto }) usage: UsageDto;
  @ApiProperty() conversationId: string;
  @ApiProperty({ enum: ['ANSWERED', 'PARTIAL', 'REFUSED_INJECTION', 'REFUSED_ROLE', 'REFUSED_ACTION', 'REFUSED_CROSS_TENANT', 'OUT_OF_SCOPE'] }) outcome: string;
  @ApiPropertyOptional({ description: 'true when the external provider failed and the local engine answered' }) degraded?: boolean;
}
