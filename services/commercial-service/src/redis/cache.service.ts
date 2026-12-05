import { Injectable, Logger } from '@nestjs/common';
import { MetricsService } from '../observability/metrics.service.js';
import { RedisService } from './redis.provider.js';

export interface CacheResult<T> {
  value: T;
  hit: boolean;
}

/**
 * Read-through cache with per-tenant generation counters: invalidation is a single INCR,
 * which makes every previously cached key of that tenant unreachable (they expire via TTL).
 */
@Injectable()
export class TenantCacheService {
  private readonly logger = new Logger(TenantCacheService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly metrics: MetricsService,
  ) {}

  private genKey(cache: string, orgId: string): string {
    return `cache:${cache}:gen:${orgId}`;
  }

  async getOrCompute<T>(cache: string, orgId: string, key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<CacheResult<T>> {
    let fullKey: string | null = null;
    try {
      const gen = (await this.redis.client.get(this.genKey(cache, orgId))) ?? '0';
      fullKey = `cache:${cache}:${orgId}:${gen}:${key}`;
      const cached = await this.redis.client.get(fullKey);
      if (cached !== null) {
        this.metrics.cacheRequests.inc({ cache, result: 'hit' });
        return { value: JSON.parse(cached) as T, hit: true };
      }
    } catch (e) {
      this.logger.warn(`cache read failed, computing directly: ${(e as Error).message}`);
    }
    this.metrics.cacheRequests.inc({ cache, result: 'miss' });
    const value = await compute();
    if (fullKey) {
      await this.redis.client.set(fullKey, JSON.stringify(value), 'EX', ttlSeconds).catch(() => undefined);
    }
    return { value, hit: false };
  }

  async invalidate(cache: string, orgId: string): Promise<void> {
    this.metrics.cacheInvalidations.inc({ cache });
    await this.redis.client.incr(this.genKey(cache, orgId)).catch((e: Error) => this.logger.warn(`cache invalidation failed: ${e.message}`));
  }
}
