import { writeFileSync } from 'node:fs';
const dec = (d) => ({ type: 'string', pattern: `^-?\\d+\\.\\d{${d}}$` });
const money = dec(2), energy = dec(3), uuid = { type: 'string', format: 'uuid' }, date = { type: 'string', format: 'date' }, dt = { type: 'string', format: 'date-time' };
const comp = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' };
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: true, required, properties });
const party = obj({ id: uuid, name: { type: 'string' }, document: { type: 'string', description: 'CNPJ' } });
const schemas = {
  'envelope': obj({ eventId: uuid, eventType: { type: 'string' }, schemaVersion: { type: 'integer', minimum: 1 }, occurredAt: dt, orgId: uuid, correlationId: { type: 'string' }, producer: { type: 'string' }, payload: { type: 'object' } }),
  'commercial.opportunity.won.v1': obj({ opportunityId: uuid, customer: obj({ id: uuid, legalName: { type: 'string' }, cnpj: { type: 'string' }, segment: { type: 'string' }, submarket: { enum: ['SE', 'S', 'NE', 'N'] } }), monthlyVolumeMwh: energy, proposedPriceBrlMwh: money, termMonths: { type: 'integer', minimum: 1 }, startDate: date, ownerId: uuid }),
  'energy.contract.activated.v1': obj({ contractId: uuid, code: { type: 'string' }, type: { enum: ['SALE', 'PURCHASE'] }, counterparty: party, submarket: { enum: ['SE', 'S', 'NE', 'N'] }, startDate: date, endDate: date, monthlyVolumeMwh: energy, priceBrlMwh: money, flexibilityPct: money, billingDay: { type: 'integer', minimum: 1, maximum: 28 }, paymentTermDays: { type: 'integer', minimum: 0 }, opportunityId: { type: ['string', 'null'], format: 'uuid' } }, ['contractId', 'code', 'type', 'counterparty', 'submarket', 'startDate', 'endDate', 'monthlyVolumeMwh', 'priceBrlMwh', 'flexibilityPct', 'billingDay', 'paymentTermDays']),
  'energy.contract.terminated.v1': obj({ contractId: uuid, terminatedAt: dt, reason: { type: 'string' } }),
  'energy.consumption.measured.v1': obj({ measurementId: uuid, contractId: uuid, customerId: uuid, competence: comp, consumedMwh: energy, contractedMwh: energy, billableMwh: energy, deviationMwh: energy, priceBrlMwh: money }),
  'financial.invoice.issued.v1': obj({ invoiceId: uuid, number: { type: 'string' }, contractId: uuid, customerId: uuid, competence: comp, amount: money, issueDate: date, dueDate: date }),
  'financial.payment.confirmed.v1': obj({ paymentId: uuid, invoiceId: uuid, customerId: uuid, amount: money, paidAt: dt, method: { enum: ['PIX', 'BOLETO', 'TED'] }, invoiceStatus: { enum: ['PAID', 'PARTIALLY_PAID'] } }),
  'financial.payment.failed.v1': obj({ attemptId: uuid, invoiceId: uuid, customerId: uuid, amount: money, reason: { type: 'string' }, attemptedAt: dt }),
  'financial.invoice.overdue.v1': obj({ invoiceId: uuid, customerId: uuid, amount: money, outstanding: money, dueDate: date, daysOverdue: { type: 'integer', minimum: 1 } }),
};
for (const [name, s] of Object.entries(schemas)) writeFileSync(`schemas/${name}.schema.json`, JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', $id: `https://energyflow.example/events/${name}.schema.json`, title: name, ...s }, null, 2) + '\n');
