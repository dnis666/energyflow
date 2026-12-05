export const CONSUMED_TOPICS = [
  'energy.contract.activated.v1',
  'financial.invoice.issued.v1',
  'financial.payment.confirmed.v1',
  'financial.payment.failed.v1',
  'financial.invoice.overdue.v1',
] as const;
export type ConsumedTopic = (typeof CONSUMED_TOPICS)[number];

export const OPPORTUNITY_WON_EVENT = 'commercial.opportunity.won';
