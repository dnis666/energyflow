import { Injectable } from '@nestjs/common';
import cluster from 'node:cluster';
import { AggregatorRegistry, collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';
import { requestClusterMetrics } from './cluster-metrics.js';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpDuration = new Histogram({
    name: 'http_server_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [this.registry],
  });

  readonly cacheRequests = new Counter({
    name: 'commercial_cache_requests_total',
    help: 'Growth metrics cache lookups by result (hit|miss)',
    labelNames: ['cache', 'result'] as const,
    registers: [this.registry],
  });

  readonly cacheInvalidations = new Counter({
    name: 'commercial_cache_invalidations_total',
    help: 'Explicit cache invalidations',
    labelNames: ['cache'] as const,
    registers: [this.registry],
  });

  readonly eventsConsumed = new Counter({
    name: 'commercial_events_consumed_total',
    help: 'Kafka events consumed by outcome (processed|duplicate|dlq|ignored)',
    labelNames: ['topic', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly outboxPublished = new Counter({
    name: 'commercial_outbox_published_total',
    help: 'Outbox rows published to Kafka',
    labelNames: ['topic', 'result'] as const,
    registers: [this.registry],
  });

  readonly stageMoves = new Counter({
    name: 'commercial_pipeline_stage_moves_total',
    help: 'Kanban moves by result',
    labelNames: ['to_stage', 'result'] as const,
    registers: [this.registry],
  });

  constructor() {
    this.registry.setDefaultLabels({ service: 'commercial-service' });
    collectDefaultMetrics({ register: this.registry });
    if (cluster.isWorker) {
      new AggregatorRegistry();
      AggregatorRegistry.setRegistries([this.registry]);
    }
  }

  /** Metrics of this process, or of all workers when running under the cluster primary. */
  scrape(): Promise<string> {
    return cluster.isWorker ? requestClusterMetrics() : this.registry.metrics();
  }
}
