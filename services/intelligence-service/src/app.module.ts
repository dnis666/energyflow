import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ActionsController } from './actions/actions.controller.js';
import { AssistantController } from './assistant/assistant.controller.js';
import { AssistantService, EXTERNAL_ENGINE, LOCAL_ENGINE } from './assistant/assistant.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { JWKS_KEY_RESOLVER, JwtVerifier, remoteJwksFactory } from './auth/jwt-verifier.js';
import { CorrelationIdMiddleware } from './common/correlation.middleware.js';
import { ProblemDetailsFilter } from './common/problem.filter.js';
import { createValidationPipe } from './common/validation.js';
import { APP_CONFIG, type AppConfig, loadConfig } from './config/app-config.js';
import { ConversationsController } from './conversations/conversations.controller.js';
import { EvaluationsController } from './evaluation/evaluations.controller.js';
import { HealthController } from './health/health.controller.js';
import { KnowledgeBaseService } from './knowledge/knowledge-base.service.js';
import { DeterministicEngine } from './llm/deterministic.engine.js';
import { OpenAiCompatibleEngine } from './llm/openai-compatible.engine.js';
import { HttpMetricsMiddleware } from './observability/http-metrics.middleware.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { MemoryStore } from './store/memory.store.js';
import { PrismaStore } from './store/prisma.store.js';
import { STORE } from './store/store.js';
import { DOWNSTREAM } from './tools/downstream.js';
import { HttpDownstream } from './tools/http-downstream.js';
import { ToolRegistry } from './tools/tool-registry.js';
import { BudgetService } from './usage/budget.service.js';
import { COUNTERS, MemoryCounters, RedisCounters } from './usage/counters.js';
import { UsageController } from './usage/usage.controller.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      useFactory: () => ({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.body.question'], censor: '[redacted]' },
        customProps: (req) => ({ correlationId: req.headers['x-correlation-id'] }),
        serializers: {
          req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
          res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        },
        autoLogging: { ignore: (req) => req.url === '/metrics' || (req.url ?? '').startsWith('/health') },
        transport: process.env.LOG_PRETTY === 'true' ? { target: 'pino-pretty' } : undefined,
      },
      }),
    }),
    ObservabilityModule,
  ],
  controllers: [AssistantController, ConversationsController, ActionsController, UsageController, EvaluationsController, HealthController],
  providers: [
    { provide: APP_CONFIG, useFactory: loadConfig },
    { provide: JWKS_KEY_RESOLVER, useFactory: remoteJwksFactory, inject: [APP_CONFIG] },
    JwtVerifier,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: STORE, useFactory: (c: AppConfig) => (c.storeDriver === 'memory' ? new MemoryStore() : new PrismaStore(c)), inject: [APP_CONFIG] },
    { provide: COUNTERS, useFactory: (c: AppConfig) => (c.counterDriver === 'memory' ? new MemoryCounters() : new RedisCounters(c)), inject: [APP_CONFIG] },
    { provide: DOWNSTREAM, useClass: HttpDownstream },
    { provide: LOCAL_ENGINE, useFactory: () => new DeterministicEngine() },
    { provide: EXTERNAL_ENGINE, useFactory: (c: AppConfig) => (c.llm.baseUrl && c.llm.apiKey ? new OpenAiCompatibleEngine(c.llm) : null), inject: [APP_CONFIG] },
    KnowledgeBaseService,
    ToolRegistry,
    BudgetService,
    AssistantService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware, HttpMetricsMiddleware).forRoutes('*path');
  }
}
