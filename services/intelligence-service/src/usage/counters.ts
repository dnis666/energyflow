import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

export interface CounterStore {
  incrBy(key: string, by: number, ttlSeconds: number): Promise<number>;
  get(key: string): Promise<number>;
  ping(): Promise<boolean>;
}

export const COUNTERS = Symbol('COUNTERS');

export class MemoryCounters implements CounterStore {
  private readonly values = new Map<string, { v: number; exp: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async incrBy(key: string, by: number, ttlSeconds: number): Promise<number> {
    const cur = this.live(key);
    const next = { v: (cur?.v ?? 0) + by, exp: cur?.exp ?? this.now() + ttlSeconds * 1000 };
    this.values.set(key, next);
    return next.v;
  }

  async get(key: string): Promise<number> {
    return this.live(key)?.v ?? 0;
  }

  async ping(): Promise<boolean> {
    return true;
  }

  private live(key: string) {
    const e = this.values.get(key);
    if (e && e.exp <= this.now()) {
      this.values.delete(key);
      return undefined;
    }
    return e;
  }
}

/**
 * Redis counters (INCRBY + EXPIRE NX in one MULTI). If Redis is unreachable the service falls back to
 * per-instance memory counters and logs it: limits stay enforced per pod instead of failing open.
 */
@Injectable()
export class RedisCounters implements CounterStore, OnModuleDestroy {
  private readonly logger = new Logger(RedisCounters.name);
  readonly client: Redis;
  private readonly fallback = new MemoryCounters();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false, connectTimeout: 2000 });
    this.client.on('error', (err) => this.logger.warn(`redis error: ${err.message}`));
  }

  async incrBy(key: string, by: number, ttlSeconds: number): Promise<number> {
    try {
      const res = await this.client.multi().incrby(key, by).expire(key, ttlSeconds, 'NX').exec();
      return Number(res?.[0]?.[1] ?? 0);
    } catch (e) {
      this.logger.warn(`counter fallback (incr ${key}): ${(e as Error).message}`);
      return this.fallback.incrBy(key, by, ttlSeconds);
    }
  }

  async get(key: string): Promise<number> {
    try {
      return Number((await this.client.get(key)) ?? 0);
    } catch {
      return this.fallback.get(key);
    }
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
