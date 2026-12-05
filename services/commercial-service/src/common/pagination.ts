import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { badRequest } from './problem.js';

export class PageQueryDto {
  /** Zero-based page index */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  page?: number = 0;

  /** Page size (1-200) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  size?: number = 20;

  /** `field,asc|desc` */
  @IsOptional() @IsString() @Matches(/^[A-Za-z]+(,(asc|desc))?$/)
  sort?: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export interface PageRequest {
  skip: number;
  take: number;
  page: number;
  size: number;
  orderBy: Record<string, 'asc' | 'desc'>;
}

export function pageRequest(q: PageQueryDto, allowedSort: string[], defaultSort: string): PageRequest {
  const page = q.page ?? 0;
  const size = q.size ?? 20;
  const [field, dir = 'asc'] = (q.sort ?? defaultSort).split(',');
  if (!allowedSort.includes(field)) throw badRequest(`sort field must be one of: ${allowedSort.join(', ')}`);
  return { skip: page * size, take: size, page, size, orderBy: { [field]: dir as 'asc' | 'desc' } };
}

export const toPage = <T>(items: T[], total: number, req: PageRequest): Page<T> => ({ items, page: req.page, size: req.size, total });
