import { Inject, Injectable, Logger } from '@nestjs/common';
import type { IHeaders } from 'kafkajs';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import { dlqOf, type EventEnvelope, parseEnvelope, PoisonMessageError } from './envelope.js';
import { KafkaService } from './kafka.service.js';
import { ProjectionHandlers } from './projection-handlers.service.js';
import type { ConsumedTopic } from './topics.js';

export type ProcessOutcome = 'processed' | 'duplicate' | 'dlq' | 'ignored';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Idempotent processing: the processed_events row and the projection changes commit in one
 * transaction. Transient failures are retried with exponential backoff, then routed to `<topic>.dlq`.
 */
@Injectable()
export class EventProcessor {
  private readonly logger = new Logger(EventProcessor.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tenant: TenantPrisma,
    private readonly handlers: ProjectionHandlers,
    private readonly kafka: KafkaService,
    private readonly cache: TenantCacheService,
    private readonly metrics: MetricsService,
  ) {}

  async process(topic: string, value: Buffer | null, key: Buffer | null = null, headers: IHeaders = {}): Promise<ProcessOutcome> {
    let envelope: EventEnvelope;
    try {
      envelope = parseEnvelope(value);
    } catch (e) {
      await this.toDlq(topic, value, key, headers, e as Error, 0);
      return this.count(topic, 'dlq');
    }
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= this.config.consumerMaxRetries; attempt++) {
      try {
        const outcome = await this.apply(topic as ConsumedTopic, envelope);
        if (outcome !== 'duplicate') await this.cache.invalidate('growth', envelope.orgId);
        return this.count(topic, outcome);
      } catch (e) {
        lastError = e as Error;
        if ((e as { code?: string }).code === 'P2002') return this.count(topic, 'duplicate');
        if (e instanceof PoisonMessageError) break;
        this.logger.warn(`event ${envelope.eventId} on ${topic} failed (attempt ${attempt}): ${lastError.message}`);
        if (attempt < this.config.consumerMaxRetries) await sleep(this.config.consumerBaseBackoffMs * 2 ** (attempt - 1));
      }
    }
    await this.toDlq(topic, value, key, headers, lastError ?? new Error('unknown'), this.config.consumerMaxRetries);
    return this.count(topic, 'dlq');
  }

  private async apply(topic: ConsumedTopic, env: EventEnvelope): Promise<ProcessOutcome> {
    const db = this.tenant.forOrg(env.orgId);
    return db.$transaction(async (tx) => {
      const seen = await tx.processedEvent.findUnique({ where: { eventId: env.eventId } });
      if (seen) return 'duplicate' as const;
      await tx.processedEvent.create({ data: { eventId: env.eventId, topic } });
      const handled = await this.handlers.handle(tx, topic, env);
      return handled ? ('processed' as const) : ('ignored' as const);
    });
  }

  private async toDlq(topic: string, value: Buffer | null, key: Buffer | null, headers: IHeaders, error: Error, attempts: number): Promise<void> {
    this.logger.error(`routing message from ${topic} to DLQ: ${error.message}`);
    const producer = await this.kafka.getProducer();
    await producer.send({
      topic: dlqOf(topic),
      messages: [
        {
          key,
          value,
          headers: { ...headers, 'x-dlq-reason': error.message.slice(0, 500), 'x-dlq-attempts': String(attempts), 'x-original-topic': topic },
        },
      ],
    });
  }

  private count(topic: string, outcome: ProcessOutcome): ProcessOutcome {
    this.metrics.eventsConsumed.inc({ topic, outcome });
    return outcome;
  }
}
