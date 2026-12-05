import { currentCorrelationId } from '../common/request-context.js';
import type { TenantTx } from '../prisma/tenant-prisma.service.js';
import { buildEnvelope, type EventEnvelope, topicOf } from './envelope.js';

export interface OutboxWrite<P> {
  orgId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: P;
}

/** Writes the event in the caller's transaction (transactional outbox). */
export async function writeOutbox<P>(tx: TenantTx, e: OutboxWrite<P>): Promise<EventEnvelope<P>> {
  const envelope = buildEnvelope(e.eventType, e.orgId, e.payload, currentCorrelationId());
  await tx.outboxEvent.create({
    data: {
      id: envelope.eventId,
      orgId: e.orgId,
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      eventType: e.eventType,
      topic: topicOf(e.eventType),
      envelope: envelope as object,
      headers: { 'x-correlation-id': envelope.correlationId },
    },
  });
  return envelope;
}
