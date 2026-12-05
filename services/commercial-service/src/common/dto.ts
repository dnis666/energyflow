import { IsInt, IsOptional, IsString, IsUUID, Length, Min } from 'class-validator';

export const SUBMARKETS = ['SE', 'S', 'NE', 'N'] as const;
export const SEGMENTS = ['INDUSTRIA', 'AGRO', 'VAREJO', 'SAUDE', 'SERVICOS', 'NAO_INFORMADO'] as const;
export const SIZES = ['MEDIO', 'GRANDE', 'CORPORATIVO', 'NAO_INFORMADO'] as const;
export const LEAD_SOURCES = ['INBOUND', 'OUTBOUND', 'INDICACAO', 'EVENTO', 'PARCEIRO'] as const;
export const CNPJ_PATTERN = /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;

export class VersionDto {
  /** Current version (optimistic concurrency). */
  @IsInt() @Min(0)
  version: number;
}

export class ReassignDto {
  @IsUUID()
  ownerId: string;
}

export class ReasonDto {
  @IsString() @Length(3, 500)
  reason: string;
}

export class IdParam {
  @IsUUID()
  id: string;
}

export class OptionalQ {
  @IsOptional() @IsString() @Length(1, 100)
  q?: string;
}
