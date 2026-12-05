import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { Consumer } from 'kafkajs';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { EventProcessor } from './event-processor.service.js';
import { KafkaService } from './kafka.service.js';
import { CONSUMED_TOPICS } from './topics.js';

@Injectable()
export class KafkaConsumerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(KafkaConsumerService.name);
  private consumer?: Consumer;
  connected = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly kafka: KafkaService,
    private readonly processor: EventProcessor,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.kafkaEnabled) return;
    void this.start().catch((e: Error) => this.logger.error(`Kafka consumer failed to start: ${e.message}`));
  }

  private async start(): Promise<void> {
    const consumer = this.kafka.kafka.consumer({ groupId: this.config.kafkaGroupId, allowAutoTopicCreation: false });
    this.consumer = consumer;
    consumer.on(consumer.events.CONNECT, () => (this.connected = true));
    consumer.on(consumer.events.DISCONNECT, () => (this.connected = false));
    consumer.on(consumer.events.CRASH, () => (this.connected = false));
    await consumer.connect();
    await consumer.subscribe({ topics: [...CONSUMED_TOPICS], fromBeginning: true });
    await consumer.run({
      autoCommit: true,
      eachMessage: async ({ topic, message }) => {
        await this.processor.process(topic, message.value, message.key, message.headers ?? {});
      },
    });
    this.logger.log(`consuming ${CONSUMED_TOPICS.join(', ')}`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumer?.disconnect().catch(() => undefined);
  }
}
