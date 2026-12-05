import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { PROBLEM_BASE, ProblemBody, ProblemException } from './problem.js';
import { currentCorrelationId } from './request-context.js';

const TITLES: Record<number, string> = {
  400: 'Invalid request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Resource not found',
  405: 'Method not allowed',
  409: 'Conflict',
  413: 'Payload too large',
  422: 'Business rule violation',
  429: 'Too many requests',
  500: 'Internal server error',
  503: 'Service unavailable',
};

export function toProblem(exception: unknown, instance?: string): ProblemBody {
  if (exception instanceof ProblemException) {
    return {
      type: PROBLEM_BASE + exception.slug,
      title: exception.title,
      status: exception.getStatus(),
      detail: exception.message,
      instance,
      ...(exception.errors ? { errors: exception.errors } : {}),
      ...exception.extensions,
    };
  }
  if (exception instanceof ThrottlerException) {
    return { type: PROBLEM_BASE + 'rate-limited', title: TITLES[429], status: 429, detail: 'Rate limit exceeded', instance };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const res = exception.getResponse();
    const message = typeof res === 'string' ? res : (res as { message?: unknown }).message;
    const detail = Array.isArray(message) ? message.join('; ') : typeof message === 'string' ? message : exception.message;
    return { type: PROBLEM_BASE + slugFor(status), title: TITLES[status] ?? 'Error', status, detail, instance };
  }
  const prismaCode = (exception as { code?: string })?.code;
  if (prismaCode === 'P2025') return { type: PROBLEM_BASE + 'not-found', title: TITLES[404], status: 404, detail: 'Resource not found', instance };
  if (prismaCode === 'P2002') return { type: PROBLEM_BASE + 'duplicate', title: TITLES[409], status: 409, detail: 'Resource already exists', instance };
  return { type: PROBLEM_BASE + 'internal-error', title: TITLES[500], status: 500, detail: 'Unexpected error', instance };
}

function slugFor(status: number): string {
  switch (status) {
    case 400: return 'validation-error';
    case 401: return 'unauthorized';
    case 403: return 'forbidden';
    case 404: return 'not-found';
    case 409: return 'conflict';
    case 429: return 'rate-limited';
    default: return status >= 500 ? 'internal-error' : 'error';
  }
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemDetails');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const body = toProblem(exception, req?.originalUrl?.split('?')[0]);
    body.correlationId = currentCorrelationId() ?? (req?.headers?.['x-correlation-id'] as string | undefined);
    if (body.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error({ err: exception, correlationId: body.correlationId }, 'Unhandled error');
    }
    if (res.headersSent) return;
    res.status(body.status).type('application/problem+json').send(JSON.stringify(body));
  }
}
