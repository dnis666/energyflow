import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AdminModule } from './admin/admin.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthGuard } from './auth/auth.guard.js';
import { JwtVerifier, JWKS_KEY_RESOLVER, remoteJwksFactory } from './auth/jwt-verifier.js';
import { UserThrottlerGuard } from './auth/user-throttler.guard.js';
import { CommonModule } from './common/common.module.js';
import { CorrelationIdMiddleware, CORRELATION_HEADER, resolveCorrelationId } from './common/correlation.middleware.js';
import { ProblemDetailsFilter } from './common/problem.filter.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { CrmModule } from './crm/crm.module.js';
import { CxModule } from './cx/cx.module.js';
import { GrowthModule } from './growth/growth.module.js';
import { HealthController } from './health/health.controller.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { HttpMetricsMiddleware } from './observability/http-metrics.middleware.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { PipelineModule } from './pipeline/pipeline.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisThrottlerStorage } from './redis/redis-throttler.storage.js';
import { RedisModule } from './redis/redis.module.js';

@Module({
  imports: [
    CommonModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        genReqId: (req, res) => {
          const id = resolveCorrelationId(req.headers[CORRELATION_HEADER]);
          req.headers[CORRELATION_HEADER] = id;
          res.setHeader('X-Correlation-Id', id);
          return id;
        },
        customProps: (req) => ({ correlationId: req.headers[CORRELATION_HEADER], service: 'commercial-service' }),
        redact: ['req.headers.authorization', 'req.headers.cookie'],
        autoLogging: { ignore: (req) => !!req.url && (req.url.startsWith('/health') || req.url.startsWith('/metrics')) },
        serializers: { req: (req) => ({ id: req.id, method: req.method, url: req.url }), res: (res) => ({ statusCode: res.statusCode }) },
      },
    }),
    ObservabilityModule,
    PrismaModule,
    RedisModule,
    AuditModule,
    MessagingModule,
    ThrottlerModule.forRootAsync({
      inject: [APP_CONFIG, RedisThrottlerStorage],
      useFactory: (config: AppConfig, storage: RedisThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: config.rateLimitPerMinute }],
        storage,
      }),
    }),
    CrmModule,
    PipelineModule,
    GrowthModule,
    CxModule,
    AdminModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: JWKS_KEY_RESOLVER, inject: [APP_CONFIG], useFactory: remoteJwksFactory },
    JwtVerifier,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: UserThrottlerGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware, HttpMetricsMiddleware).forRoutes('*path');
  }
}
