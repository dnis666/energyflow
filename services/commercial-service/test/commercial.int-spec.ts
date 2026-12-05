import { Kafka, logLevel } from 'kafkajs';
import { newId } from '../src/common/ids.js';
import { createOrg, startTestApp, type TestContext } from './support/test-app.js';

let ctx: TestContext;
let EventProcessor: typeof import('../src/messaging/event-processor.service.js').EventProcessor;
let a: Awaited<ReturnType<typeof createOrg>>;
let b: Awaited<ReturnType<typeof createOrg>>;

const proposal = { monthlyVolumeMwh: '120.000', proposedPriceBrlMwh: '245.50', termMonths: 24, startDate: '2027-02-01' };

async function newOpportunity(owner = a.rep1, extra: Record<string, unknown> = {}) {
  const res = await ctx.request('POST', '/opportunities', owner, { title: `Oportunidade ${newId().slice(0, 6)}`, customerId: a.customerId, ...proposal, ...extra });
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number; stage: string };
}

beforeAll(async () => {
  ctx = await startTestApp();
  ({ EventProcessor } = await import('../src/messaging/event-processor.service.js'));
  a = await createOrg(ctx.prisma, 'a');
  b = await createOrg(ctx.prisma, 'b');
});

afterAll(async () => {
  await ctx?.close();
});

describe('stage move → outbox → Kafka', () => {
  it('publishes commercial.opportunity.won.v1 with the request correlation id', async () => {
    const consumer = new Kafka({ clientId: 'it-reader', brokers: [ctx.env.KAFKA_BROKERS], logLevel: logLevel.NOTHING }).consumer({ groupId: `it-reader-${newId()}` });
    const received: { key: string | null; value: any; headers: Record<string, string> }[] = [];
    await consumer.connect();
    await consumer.subscribe({ topic: 'commercial.opportunity.won.v1', fromBeginning: true });
    await consumer.run({
      eachMessage: async ({ message }) => {
        const headers = Object.fromEntries(Object.entries(message.headers ?? {}).map(([k, v]) => [k, v?.toString() ?? '']));
        received.push({ key: message.key?.toString() ?? null, value: JSON.parse(message.value!.toString()), headers });
      },
    });

    try {
      let opp = await newOpportunity(a.rep1, { stage: 'QUALIFIED_LEAD' });
      for (const toStage of ['CONTACT_ESTABLISHED', 'PROPOSAL']) {
        const r = await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage, position: 0, version: opp.version });
        expect(r.status).toBe(200);
        opp = r.body;
      }
      const correlationId = newId();
      const won = await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'CONTRACT_SIGNED', position: 0, version: opp.version }, { 'X-Correlation-Id': correlationId });
      expect(won.status).toBe(200);
      expect(won.body.stage).toBe('CONTRACT_SIGNED');
      expect(won.headers.get('x-correlation-id')).toBe(correlationId);

      const outbox = await ctx.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: opp.id } });
      expect(outbox.eventType).toBe('commercial.opportunity.won');

      const deadline = Date.now() + 30_000;
      let msg: (typeof received)[number] | undefined;
      while (!msg && Date.now() < deadline) {
        msg = received.find((m) => m.value.payload?.opportunityId === opp.id);
        if (!msg) await new Promise((r) => setTimeout(r, 200));
      }
      expect(msg).toBeDefined();
      expect(msg!.value).toMatchObject({ eventType: 'commercial.opportunity.won', schemaVersion: 1, orgId: a.orgId, correlationId, producer: 'commercial-service' });
      expect(msg!.value.payload.customer.id).toBe(a.customerId);
      expect(msg!.headers['x-correlation-id']).toBe(correlationId);
      expect(msg!.key).toBe(opp.id);

      const sent = await ctx.prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
      expect(sent.sentAt).not.toBeNull();
    } finally {
      await consumer.disconnect();
    }
  });
});

describe('consumed events', () => {
  it('processes a duplicated event exactly once', async () => {
    const processor = ctx.app.get(EventProcessor);
    const invoiceId = newId();
    const envelope = {
      eventId: newId(),
      eventType: 'financial.invoice.issued',
      schemaVersion: 1,
      occurredAt: '2026-11-05T10:00:00Z',
      orgId: a.orgId,
      correlationId: newId(),
      producer: 'financial-service',
      payload: { invoiceId, customerId: a.customerId, number: 'NF-IT-1', competence: '2026-10', amount: '15000.00', issueDate: '2026-11-05', dueDate: '2026-11-20' },
    };
    const raw = Buffer.from(JSON.stringify(envelope));
    expect(await processor.process('financial.invoice.issued.v1', raw)).toBe('processed');
    expect(await processor.process('financial.invoice.issued.v1', raw)).toBe('duplicate');
    await Promise.all([processor.process('financial.invoice.issued.v1', raw), processor.process('financial.invoice.issued.v1', raw)]);

    expect(await ctx.prisma.invoiceProjection.count({ where: { id: invoiceId } })).toBe(1);
    expect(await ctx.prisma.timelineEvent.count({ where: { sourceEventId: envelope.eventId } })).toBe(1);
    expect(await ctx.prisma.processedEvent.count({ where: { eventId: envelope.eventId } })).toBe(1);
  });

  it('routes a poison message to the DLQ', async () => {
    const processor = ctx.app.get(EventProcessor);
    expect(await processor.process('financial.invoice.issued.v1', Buffer.from('{not json'))).toBe('dlq');
  });
});

describe('tenant isolation', () => {
  it('returns 404 when reading or updating another tenant’s records', async () => {
    const opp = await newOpportunity();
    expect((await ctx.request('GET', `/opportunities/${opp.id}`, b.manager)).status).toBe(404);
    expect((await ctx.request('PATCH', `/opportunities/${opp.id}`, b.manager, { version: opp.version, title: 'hijack' })).status).toBe(404);
    expect((await ctx.request('POST', `/opportunities/${opp.id}/move`, b.manager, { toStage: 'QUALIFIED_LEAD', position: 0, version: opp.version })).status).toBe(404);
    expect((await ctx.request('GET', `/customers/${a.customerId}`, b.admin)).status).toBe(404);
    expect((await ctx.request('PATCH', `/customers/${a.customerId}`, b.admin, { version: 0, tradeName: 'Hijacked' })).status).toBe(404);

    const board = await ctx.request('GET', '/pipeline/board', b.manager);
    expect(board.status).toBe(200);
    const ids = board.body.columns.flatMap((c: any) => c.cards.map((x: any) => x.id));
    expect(ids).not.toContain(opp.id);

    const still = await ctx.request('GET', `/opportunities/${opp.id}`, a.manager);
    expect(still.status).toBe(200);
    expect(still.body.title).not.toBe('hijack');
  });

  it('rejects requests without a valid token', async () => {
    expect((await ctx.request('GET', '/opportunities', null)).status).toBe(401);
    const bad = await fetch(`${ctx.baseUrl}/opportunities`, { headers: { Authorization: 'Bearer abc.def.ghi' } });
    expect(bad.status).toBe(401);
    expect(bad.headers.get('content-type')).toContain('application/problem+json');
  });
});

describe('role restrictions', () => {
  it('a representative cannot see or move another representative’s opportunity', async () => {
    const mine = await newOpportunity(a.rep1);
    const theirs = await newOpportunity(a.rep2);

    const list = await ctx.request('GET', '/opportunities?size=100', a.rep1);
    expect(list.status).toBe(200);
    const ids = list.body.items.map((o: any) => o.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
    expect(list.body.items.every((o: any) => o.ownerId === a.rep1.id)).toBe(true);

    expect((await ctx.request('GET', `/opportunities/${theirs.id}`, a.rep1)).status).toBe(404);
    expect((await ctx.request('POST', `/opportunities/${theirs.id}/move`, a.rep1, { toStage: 'QUALIFIED_LEAD', position: 0, version: 0 })).status).toBe(404);

    const board = await ctx.request('GET', '/pipeline/board', a.rep1);
    const boardIds = board.body.columns.flatMap((c: any) => c.cards.map((x: any) => x.id));
    expect(boardIds).not.toContain(theirs.id);

    const mgr = await ctx.request('GET', `/opportunities/${theirs.id}`, a.manager);
    expect(mgr.status).toBe(200);
  });

  it('a representative cannot reassign or read growth metrics', async () => {
    const opp = await newOpportunity(a.rep1);
    expect((await ctx.request('POST', `/opportunities/${opp.id}/reassign`, a.rep1, { ownerId: a.rep2.id })).status).toBe(403);
    expect((await ctx.request('GET', '/growth/metrics', a.rep1)).status).toBe(403);
    expect((await ctx.request('GET', '/growth/metrics', a.manager)).status).toBe(200);
  });
});

describe('optimistic concurrency on the board', () => {
  it('two concurrent moves of the same card: one wins, the other gets 409', async () => {
    const opp = await newOpportunity(a.rep1);
    const [r1, r2] = await Promise.all([
      ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'QUALIFIED_LEAD', position: 0, version: opp.version }),
      ctx.request('POST', `/opportunities/${opp.id}/move`, a.manager, { toStage: 'QUALIFIED_LEAD', position: 1, version: opp.version }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.headers.get('content-type')).toContain('application/problem+json');

    const final = await ctx.prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id } });
    expect(final.version).toBe(opp.version + 1);
    expect(await ctx.prisma.opportunityStageHistory.count({ where: { opportunityId: opp.id } })).toBe(2);
  });

  it('a stale version gets 409 with the current version', async () => {
    const opp = await newOpportunity(a.rep1);
    expect((await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'QUALIFIED_LEAD', position: 0, version: opp.version })).status).toBe(200);
    const stale = await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'CONTACT_ESTABLISHED', position: 0, version: opp.version });
    expect(stale.status).toBe(409);
    expect(stale.body.currentVersion).toBe(opp.version + 1);
  });

  it('invalid transitions are 422', async () => {
    const opp = await newOpportunity(a.rep1);
    const skip = await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'NEGOTIATION', position: 0, version: opp.version });
    expect(skip.status).toBe(422);
    const lost = await ctx.request('POST', `/opportunities/${opp.id}/move`, a.rep1, { toStage: 'LOST', position: 0, version: opp.version });
    expect(lost.status).toBe(422);
  });
});

describe('growth cache', () => {
  it('serves the second call from cache and invalidates on writes', async () => {
    const first = await ctx.request('GET', '/growth/metrics', a.manager);
    const second = await ctx.request('GET', '/growth/metrics', a.manager);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(second.body).toEqual(first.body);
    await newOpportunity(a.rep1);
    const third = await ctx.request('GET', '/growth/metrics', a.manager);
    expect(third.headers.get('x-cache')).toBe('MISS');
  });
});

describe('LGPD masking and access audit', () => {
  it('masks personal data for auditors and logs unmasked reads', async () => {
    const lead = await ctx.request('POST', '/leads', a.rep1, {
      companyName: 'Metalúrgica Teste',
      cnpj: '12.345.678/0001-95',
      contactName: 'Fulana de Tal',
      email: 'fulana@metalurgica.test',
      phone: '+55 11 98888-7777',
      source: 'INBOUND',
      segment: 'INDUSTRIA',
      estimatedMonthlyMwh: '800.000',
    });
    expect(lead.status).toBe(201);
    expect(lead.body.score).toBeGreaterThan(0);

    const auditor = { ...a.admin, id: newId(), username: 'auditor.a', roles: ['AUDITOR' as const] };
    const masked = await ctx.request('GET', `/leads/${lead.body.id}`, auditor);
    expect(masked.status).toBe(200);
    expect(masked.body.email).not.toBe('fulana@metalurgica.test');
    expect(masked.body.email).toContain('***');

    const clear = await ctx.request('GET', `/leads/${lead.body.id}`, a.rep1);
    expect(clear.body.email).toBe('fulana@metalurgica.test');

    const log = await ctx.request('GET', '/admin/personal-data-access-log', a.admin);
    expect(log.status).toBe(200);
    expect(log.body.items.some((e: any) => e.resourceId === lead.body.id)).toBe(true);
    expect((await ctx.request('GET', '/admin/personal-data-access-log', a.rep1)).status).toBe(403);
  });
});

describe('read endpoints smoke', () => {
  it.each([
    '/pipeline/board',
    '/pipeline/conversion',
    '/customers',
    `/customers/${'{customer}'}`,
    `/customers/${'{customer}'}/timeline`,
    `/customers/${'{customer}'}/health`,
    '/customers/segmentation',
    '/leads',
    '/activities',
    '/sales-reps',
    '/growth/revenue-forecast?months=6',
    '/cx/health-scores',
    '/cx/churn-risk',
    '/cx/renewals',
    '/cx/tickets',
    '/cx/tickets/sla-summary',
    '/cx/surveys',
    '/cx/satisfaction',
    '/cx/onboardings',
    '/admin/organization',
    '/admin/users',
  ])('GET %s → 200 for an admin', async (path) => {
    const res = await ctx.request('GET', path.replace('{customer}', a.customerId), a.admin);
    expect(res.status).toBe(200);
  });
});
