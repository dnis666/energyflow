import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import type { CallerContext } from '../auth/principal.js';
import { buildQuery, type Downstream, type DownstreamResponse, UpstreamError } from './downstream.js';
import type { EndpointSpec } from './endpoint-map.js';

@Injectable()
export class HttpDownstream implements Downstream {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async get<T>(spec: EndpointSpec, caller: CallerContext, query?: Record<string, string | undefined>): Promise<DownstreamResponse<T>> {
    const pathAndQuery = buildQuery(spec, query);
    const url = `${this.config.services[spec.service]}${pathAndQuery}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${caller.token}`,
          accept: 'application/json',
          'x-correlation-id': caller.correlationId,
        },
        signal: AbortSignal.timeout(this.config.downstreamTimeoutMs),
      });
    } catch (e) {
      const timeout = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
      throw new UpstreamError(spec.id, timeout ? 'timeout' : 'network', `${spec.id}: ${timeout ? 'timeout' : (e as Error).message}`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new UpstreamError(spec.id, res.status, `${spec.id}: HTTP ${res.status}`);
    }
    const body = (await res.json()) as T;
    return { body, url: pathAndQuery, retrievedAt: new Date().toISOString() };
  }
}
