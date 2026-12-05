import type { CallerContext } from '../auth/principal.js';
import type { EndpointSpec } from './endpoint-map.js';

export class UpstreamError extends Error {
  constructor(
    readonly endpointId: string,
    readonly status: number | 'timeout' | 'network',
    message: string,
  ) {
    super(message);
  }

  get denied(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export interface DownstreamResponse<T = unknown> {
  body: T;
  url: string;
  retrievedAt: string;
}

/** Read-only port to the domain services. Implementations: HTTP (live) and fixtures (offline eval). */
export interface Downstream {
  get<T = unknown>(spec: EndpointSpec, caller: CallerContext, query?: Record<string, string | undefined>): Promise<DownstreamResponse<T>>;
}

export const DOWNSTREAM = Symbol('DOWNSTREAM');

export function buildQuery(spec: EndpointSpec, query: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...(spec.query ?? {}), ...query })) if (v !== undefined && v !== '') params.set(k, v);
  const qs = params.toString();
  return qs ? `${spec.path}?${qs}` : spec.path;
}

export function itemsOf<T = Record<string, unknown>>(body: unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    for (const key of ['items', 'content', 'data', 'results']) if (Array.isArray(b[key])) return b[key] as T[];
  }
  return [];
}

/** Walks `{items,page,size,total}` pages up to spec.maxPages. */
export async function getAllPages<T = Record<string, unknown>>(
  downstream: Downstream,
  spec: EndpointSpec,
  caller: CallerContext,
  query: Record<string, string | undefined> = {},
): Promise<{ items: T[]; url: string; retrievedAt: string; truncated: boolean }> {
  const first = await downstream.get(spec, caller, { ...query, page: '0' });
  const items = itemsOf<T>(first.body);
  const total = Number((first.body as { total?: unknown })?.total ?? items.length);
  const size = Number((first.body as { size?: unknown })?.size ?? (items.length || 1));
  let page = 1;
  while (spec.paged && items.length < total && page < (spec.maxPages ?? 1)) {
    const next = await downstream.get(spec, caller, { ...query, page: String(page) });
    const more = itemsOf<T>(next.body);
    if (!more.length) break;
    items.push(...more);
    page++;
  }
  return { items, url: first.url, retrievedAt: first.retrievedAt, truncated: items.length < total && size > 0 };
}
