export interface ProblemFieldError {
  field?: string;
  message?: string;
  code?: string;
  [key: string]: unknown;
}

export type ApiErrorKind = 'unavailable' | 'unreachable' | 'unauthorized' | 'forbidden' | 'not-found' | 'conflict' | 'validation' | 'server' | 'client';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly kind: ApiErrorKind,
    readonly title: string,
    readonly detail: string | null,
    readonly correlationId: string | null,
    readonly endpoint: string,
    readonly errors: ProblemFieldError[] = [],
  ) {
    super(detail ?? title);
    this.name = 'ApiError';
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

export function toApiError(e: unknown, fallbackEndpoint = ''): ApiError {
  if (isApiError(e)) return e;
  const msg = e instanceof Error ? e.message : String(e);
  return new ApiError(0, 'client', 'Erro inesperado', msg, null, fallbackEndpoint);
}
