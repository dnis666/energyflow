import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { KafkaService } from './kafka.service.js';

interface OutboxRow {
  id: string;
  topic: string;
  aggregate_id: string;
  event_type: string;
  envelope: unknown;
  headers: Record<string, string> | null;
}

/** Polls unsent outbox rows (FOR UPDATE SKIP LOCKED, safe with several instances) and publishes them. */
@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly kafka: KafkaService,
    private readonly metrics: MetricsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.kafkaEnabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.outboxPollMs);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while ((await this.publishBatch()) > 0) {
        /* drain */
      }
    } catch (e) {
      this.logger.warn(`outbox relay iteration failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async publishBatch(limit = 100): Promise<number> {
    const producer = await this.kafka.getProducer();
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<OutboxRow[]>`
          SELECT id, topic, aggregate_id, event_type, envelope, headers FROM outbox_events
          WHERE sent_at IS NULL ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
        if (!rows.length) return 0;
        try {
          await producer.sendBatch({
            acks: -1,
            topicMessages: groupByTopic(rows),
          });
        } catch (e) {
          const msg = (e as Error).message.slice(0, 500);
          await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { attempts: { increment: 1 }, lastError: msg } });
          rows.forEach((r) => this.metrics.outboxPublished.inc({ topic: r.topic, result: 'error' }));
          return 0;
        }
        await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
        rows.forEach((r) => this.metrics.outboxPublished.inc({ topic: r.topic, result: 'sent' }));
        return rows.length;
      },
      { timeout: 30_000 },
    );
  }
}

function groupByTopic(rows: OutboxRow[]) {
  const by = new Map<string, { key: string; value: string; headers: Record<string, string> }[]>();
  for (const r of rows) {
    const list = by.get(r.topic) ?? [];
    list.push({
      key: r.aggregate_id,
      value: JSON.stringify(r.envelope),
      headers: { ...(r.headers ?? {}), 'event-type': r.event_type, 'event-id': r.id },
    });
    by.set(r.topic, list);
  }
  return [...by.entries()].map(([topic, messages]) => ({ topic, messages }));
}
