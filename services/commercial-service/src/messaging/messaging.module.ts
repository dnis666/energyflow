import { Global, Module } from '@nestjs/common';
import { EventProcessor } from './event-processor.service.js';
import { KafkaConsumerService } from './kafka-consumer.service.js';
import { KafkaService } from './kafka.service.js';
import { OutboxRelayService } from './outbox-relay.service.js';
import { ProjectionHandlers } from './projection-handlers.service.js';

@Global()
@Module({
  providers: [KafkaService, OutboxRelayService, ProjectionHandlers, EventProcessor, KafkaConsumerService],
  exports: [KafkaService, OutboxRelayService, EventProcessor, KafkaConsumerService],
})
export class MessagingModule {}
