import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { APP_CONFIG } from '../config/app-config';
import { ApiError, ApiErrorKind, ProblemFieldError } from './api-error';

/** 'collection' requests treat a 404 as "endpoint not available yet"; 'item' requests treat it as "resource not found". */
export const RESOURCE_KIND = new HttpContextToken<'collection' | 'item'>(() => 'collection');

const CORRELATION_HEADER = 'X-Correlation-Id';

function newCorrelationId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

interface ProblemBody {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: ProblemFieldError[];
  message?: string | string[];
}

const TITLES: Record<ApiErrorKind, string> = {
  unavailable: 'Endpoint indisponível',
  unreachable: 'Serviço indisponível',
  unauthorized: 'Sessão expirada',
  forbidden: 'Acesso negado',
  'not-found': 'Registro não encontrado',
  conflict: 'Conflito de estado',
  validation: 'Dados inválidos',
  server: 'Erro no servidor',
  client: 'Erro na requisição',
};

export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  const config = inject(APP_CONFIG);
  if (!req.url.startsWith(config.apiBase) && !req.url.startsWith('/api/')) return next(req);

  const auth = inject(AuthService);
  const correlationId = req.headers.get(CORRELATION_HEADER) ?? newCorrelationId();
  const token = auth.accessToken();
  let headers = req.headers.set(CORRELATION_HEADER, correlationId);
  if (token) headers = headers.set('Authorization', `Bearer ${token}`);
  const kindOfResource = req.context.get(RESOURCE_KIND);

  return next(req.clone({ headers })).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);
      const body = (typeof err.error === 'object' && err.error !== null ? err.error : {}) as ProblemBody;
      const contentType = err.headers?.get('Content-Type') ?? '';
      const isProblem = contentType.includes('problem+json') || typeof body.title === 'string';
      let kind: ApiErrorKind;
      const s = err.status;
      if (s === 0 || s === 502 || s === 503 || s === 504) kind = 'unreachable';
      else if (s === 404) kind = kindOfResource === 'collection' ? 'unavailable' : 'not-found';
      else if (s === 405 || s === 501) kind = 'unavailable';
      else if (s === 401) kind = 'unauthorized';
      else if (s === 403) kind = 'forbidden';
      else if (s === 409) kind = 'conflict';
      else if (s === 400 || s === 422) kind = 'validation';
      else if (s >= 500) kind = 'server';
      else kind = 'client';

      const detail =
        kind === 'unavailable'
          ? `O endpoint ${req.method} ${req.urlWithParams.split('?')[0]} ainda não está disponível no backend.`
          : kind === 'unreachable'
            ? `Não foi possível contactar o serviço responsável por ${req.urlWithParams.split('?')[0]}.`
            : (body.detail ?? (Array.isArray(body.message) ? body.message.join('; ') : body.message) ?? null);

      return throwError(
        () =>
          new ApiError(
            s,
            kind,
            isProblem && body.title && kind !== 'unavailable' ? body.title : TITLES[kind],
            detail,
            (err.headers?.get(CORRELATION_HEADER) ?? correlationId).split(',')[0].trim(),
            `${req.method} ${req.url}`,
            Array.isArray(body.errors) ? body.errors : [],
          ),
      );
    }),
  );
};
