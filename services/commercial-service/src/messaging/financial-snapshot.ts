import { dec, ZERO } from '../common/decimal.js';
import type { Decimal } from '../common/decimal.js';

export interface InvoiceState {
  amount: { toString(): string };
  paidAmount: { toString(): string };
  dueDate: Date;
  status: string;
  paidLate: boolean;
  lastPaidAt: Date | null;
}

export interface SnapshotValues {
  openAmount: Decimal;
  overdueAmount: Decimal;
  overdueInvoiceCount: number;
  invoiceCount: number;
  latePaymentCount: number;
  onTimePaymentCount: number;
  lastPaymentAt: Date | null;
}

const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Derives per-customer receivable figures from the invoice projection. */
export function computeSnapshot(invoices: InvoiceState[], now: Date): SnapshotValues {
  const today = startOfDay(now);
  let openAmount = ZERO;
  let overdueAmount = ZERO;
  let overdueInvoiceCount = 0;
  let late = 0;
  let onTime = 0;
  let lastPaymentAt: Date | null = null;
  for (const inv of invoices) {
    if (inv.status === 'CANCELLED') continue;
    const outstanding = dec(inv.amount).minus(dec(inv.paidAmount));
    if (inv.lastPaidAt && (!lastPaymentAt || inv.lastPaidAt > lastPaymentAt)) lastPaymentAt = inv.lastPaidAt;
    if (outstanding.gt(0)) {
      openAmount = openAmount.plus(outstanding);
      if (inv.dueDate < today) {
        overdueAmount = overdueAmount.plus(outstanding);
        overdueInvoiceCount++;
      }
    } else if (inv.paidLate) late++;
    else onTime++;
  }
  return {
    openAmount,
    overdueAmount,
    overdueInvoiceCount,
    invoiceCount: invoices.filter((i) => i.status !== 'CANCELLED').length,
    latePaymentCount: late,
    onTimePaymentCount: onTime,
    lastPaymentAt,
  };
}
