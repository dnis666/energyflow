import { HttpClient, HttpContext, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { APP_CONFIG } from '../config/app-config';
import { RESOURCE_KIND } from '../http/api.interceptor';

/** Decimal values travel as strings ("1234.56"); never convert money to number for arithmetic. */
export type Decimal = string;
/** ISO date "2026-12-04". */
export type IsoDate = string;
/** ISO timestamp "2026-12-04T10:00:00Z". */
export type IsoDateTime = string;
/** Competence (billing month) "2026-10". */
export type Competence = string;
export type Uuid = string;

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export interface PageQuery {
  page?: number;
  size?: number;
  sort?: string | null;
}

export type QueryValue = string | number | boolean | null | undefined | readonly (string | number)[];
export type Query = Record<string, QueryValue>;

export function toParams(query: Query | undefined): HttpParams {
  let params = new HttpParams();
  if (!query) return params;
  for (const [k, v] of Object.entries(query)) {
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) {
      for (const item of v) params = params.append(k, String(item));
    } else {
      params = params.set(k, String(v));
    }
  }
  return params;
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly base = inject(APP_CONFIG).apiBase;

  url(path: string): string {
    return `${this.base}${path}`;
  }

  list<T>(path: string, query?: Query): Observable<T> {
    return this.http.get<T>(this.url(path), { params: toParams(query) });
  }

  item<T>(path: string, query?: Query): Observable<T> {
    return this.http.get<T>(this.url(path), {
      params: toParams(query),
      context: new HttpContext().set(RESOURCE_KIND, 'item'),
    });
  }

  post<T>(path: string, body: unknown, opts: { idempotent?: boolean; idempotencyKey?: string } = {}): Observable<T> {
    return this.http.post<T>(this.url(path), body, { headers: this.mutationHeaders(opts), context: this.itemContext() });
  }

  patch<T>(path: string, body: unknown, opts: { idempotent?: boolean; idempotencyKey?: string } = {}): Observable<T> {
    return this.http.patch<T>(this.url(path), body, { headers: this.mutationHeaders(opts), context: this.itemContext() });
  }

  put<T>(path: string, body: unknown, opts: { idempotent?: boolean; idempotencyKey?: string } = {}): Observable<T> {
    return this.http.put<T>(this.url(path), body, { headers: this.mutationHeaders(opts), context: this.itemContext() });
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<T>(this.url(path), { context: this.itemContext() });
  }

  private itemContext(): HttpContext {
    return new HttpContext().set(RESOURCE_KIND, 'item');
  }

  private mutationHeaders(opts: { idempotent?: boolean; idempotencyKey?: string }): HttpHeaders {
    let h = new HttpHeaders();
    if (opts.idempotent || opts.idempotencyKey) h = h.set('Idempotency-Key', opts.idempotencyKey ?? newIdempotencyKey());
    return h;
  }
}
