import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/decorators.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { KafkaConsumerService } from '../messaging/kafka-consumer.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.provider.js';

const withTimeout = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly consumer: KafkaConsumerService,
  ) {}

  @Get()
  liveness() {
    return { status: 'UP' };
  }

  /** Ready when PostgreSQL and Redis answer. Kafka is reported but only degrades (async paths retry). */
  @Get('ready')
  async readiness(@Res({ passthrough: true }) res: Response) {
    const check = async (fn: () => Promise<unknown>) => {
      try {
        await withTimeout(fn());
        return 'UP';
      } catch {
        return 'DOWN';
      }
    };
    const [database, redis] = await Promise.all([check(() => this.prisma.$queryRaw`SELECT 1`), check(() => this.redis.client.ping())]);
    const kafka = !this.config.kafkaEnabled ? 'DISABLED' : this.consumer.connected ? 'UP' : 'DOWN';
    const ready = database === 'UP' && redis === 'UP';
    res.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ready ? (kafka === 'DOWN' ? 'DEGRADED' : 'UP') : 'DOWN', components: { database, redis, kafka } };
  }
}
