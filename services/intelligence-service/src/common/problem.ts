import { HttpException, HttpStatus } from '@nestjs/common';

export interface ProblemFieldError {
  field: string;
  message: string;
}

export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  correlationId?: string;
  errors?: ProblemFieldError[];
  [k: string]: unknown;
}

export const PROBLEM_BASE = 'https://energyflow.example/problems/';

export class ProblemException extends HttpException {
  constructor(
    status: number,
    readonly slug: string,
    readonly title: string,
    detail?: string,
    readonly errors?: ProblemFieldError[],
    readonly extensions: Record<string, unknown> = {},
  ) {
    super(detail ?? title, status);
  }
}

export const notFound = (resource: string, id?: string) =>
  new ProblemException(HttpStatus.NOT_FOUND, 'not-found', 'Resource not found', id ? `${resource} ${id} not found` : `${resource} not found`);

export const conflict = (slug: string, detail: string, extensions: Record<string, unknown> = {}) =>
  new ProblemException(HttpStatus.CONFLICT, slug, 'Conflict', detail, undefined, extensions);

export const unprocessable = (slug: string, detail: string, errors?: ProblemFieldError[]) =>
  new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, slug, 'Business rule violation', detail, errors);

export const forbidden = (detail = 'Insufficient role for this operation') =>
  new ProblemException(HttpStatus.FORBIDDEN, 'forbidden', 'Forbidden', detail);

export const badRequest = (detail: string, errors?: ProblemFieldError[]) =>
  new ProblemException(HttpStatus.BAD_REQUEST, 'validation-error', 'Invalid request', detail, errors);

export const tooManyRequests = (slug: string, detail: string, retryAfterSeconds: number, extensions: Record<string, unknown> = {}) =>
  new ProblemException(HttpStatus.TOO_MANY_REQUESTS, slug, 'Too many requests', detail, undefined, { retryAfterSeconds, ...extensions });
