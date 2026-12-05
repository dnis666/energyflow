import { Global, Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';
import { HttpMetricsMiddleware } from './http-metrics.middleware.js';

@Global()
@Module({ providers: [MetricsService, HttpMetricsMiddleware], controllers: [MetricsController], exports: [MetricsService, HttpMetricsMiddleware] })
export class ObservabilityModule {}
