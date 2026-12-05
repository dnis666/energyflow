import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.provider.js';

const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

@Injectable()
export class LockService {
  constructor(private readonly redis: RedisService) {}

  /** Non-blocking acquire (SET NX PX). Returns a release function, or null when someone else holds the lock. */
  async tryAcquire(key: string, ttlMs = 5000): Promise<(() => Promise<void>) | null> {
    const token = randomUUID();
    const ok = await this.redis.client.set(`lock:${key}`, token, 'PX', ttlMs, 'NX');
    if (ok !== 'OK') return null;
    return async () => {
      await this.redis.client.eval(RELEASE, 1, `lock:${key}`, token);
    };
  }
}
