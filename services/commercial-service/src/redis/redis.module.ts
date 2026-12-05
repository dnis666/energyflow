import { Global, Module } from '@nestjs/common';
import { TenantCacheService } from './cache.service.js';
import { LockService } from './lock.service.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { RedisService } from './redis.provider.js';

@Global()
@Module({
  providers: [RedisService, LockService, TenantCacheService, RedisThrottlerStorage],
  exports: [RedisService, LockService, TenantCacheService, RedisThrottlerStorage],
})
export class RedisModule {}
