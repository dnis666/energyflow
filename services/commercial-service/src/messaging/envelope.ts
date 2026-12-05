import { newId } from '../common/ids.js';

export const PRODUCER = 'commercial-service';

export interface EventEnvelope<P = Record<string, unknown>> {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  occurredAt: string;
  orgId: string;
  correlationId: string;
  producer: string;
  payload: P;
}

export const topicOf = (eventType: string, major = 1): string => `${eventType}.v${major}`;
export const dlqOf = (topic: string): string => `${topic}.dlq`;

export function buildEnvelope<P>(eventType: string, orgId: string, payload: P, correlationId?: string, occurredAt = new Date()): EventEnvelope<P> {
  return {
    eventId: newId(),
    eventType,
    schemaVersion: 1,
    occurredAt: occurredAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    orgId,
    correlationId: correlationId ?? newId(),
    producer: PRODUCER,
    payload,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PoisonMessageError extends Error {}

export function parseEnvelope(raw: Buffer | string | null): EventEnvelope {
  if (!raw) throw new PoisonMessageError('empty message');
  let v: any;
  try {
    v = JSON.parse(raw.toString());
  } catch {
    throw new PoisonMessageError('message is not valid JSON');
  }
  if (!v || typeof v !== 'object') throw new PoisonMessageError('envelope must be an object');
  if (typeof v.eventId !== 'string' || !UUID.test(v.eventId)) throw new PoisonMessageError('eventId must be a uuid');
  if (typeof v.orgId !== 'string' || !UUID.test(v.orgId)) throw new PoisonMessageError('orgId must be a uuid');
  if (typeof v.eventType !== 'string') throw new PoisonMessageError('eventType missing');
  if (!v.payload || typeof v.payload !== 'object') throw new PoisonMessageError('payload missing');
  return v as EventEnvelope;
}
