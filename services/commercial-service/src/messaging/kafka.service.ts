import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Kafka, logLevel, Partitioners, Producer } from 'kafkajs';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Injectable()
export class KafkaService implements OnModuleDestroy {
  private readonly logger = new Logger(KafkaService.name);
  readonly kafka: Kafka;
  private producer?: Producer;
  private connecting?: Promise<Producer>;

  constructor(@Inject(APP_CONFIG) readonly config: AppConfig) {
    this.kafka = new Kafka({
      clientId: config.kafkaClientId,
      brokers: config.kafkaBrokers,
      logLevel: logLevel.WARN,
      retry: { initialRetryTime: 300, retries: 8 },
      logCreator: () => ({ level, log }) => {
        const msg = `${log.message}${log.error ? `: ${log.error}` : ''}`;
        if (level <= logLevel.ERROR) this.logger.error(msg);
        else if (level === logLevel.WARN) this.logger.warn(msg);
      },
    });
  }

  async getProducer(): Promise<Producer> {
    if (this.producer) return this.producer;
    this.connecting ??= (async () => {
      const p = this.kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, idempotent: true, maxInFlightRequests: 1, allowAutoTopicCreation: false });
      await p.connect();
      this.producer = p;
      return p;
    })().finally(() => (this.connecting = undefined));
    return this.connecting;
  }

  async onModuleDestroy(): Promise<void> {
    await this.producer?.disconnect().catch(() => undefined);
  }
}
