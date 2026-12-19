import type { Currency, InvoiceStatus } from './validation';
import type { InvoiceRecord } from './types';

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function daysBetween(startIso: string, endIso: string): number {
  const [y1, m1, d1] = startIso.split('-').map(Number);
  const [y2, m2, d2] = endIso.split('-').map(Number);
  const a = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const b = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((b - a) / 86_400_000);
}

export function formatMoney(cents: number, currency: Currency = 'USD'): string {
  const amount = cents / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function getInvoiceDaysOverdue(invoice: Pick<InvoiceRecord, 'dueDate' | 'status'>): number {
  if (invoice.status === 'paid' || invoice.status === 'written_off' || invoice.status === 'draft') {
    return 0;
  }
  const diff = daysBetween(invoice.dueDate, todayIsoDate());
  return diff > 0 ? diff : 0;
}

export function getInvoiceBalanceCents(invoice: Pick<InvoiceRecord, 'amountCents' | 'amountPaidCents'>): number {
  return Math.max(0, invoice.amountCents - invoice.amountPaidCents);
}

export function getAccruedLateFeeCents(
  invoice: Pick<InvoiceRecord, 'amountCents' | 'amountPaidCents' | 'dueDate' | 'status' | 'lateFeeRateAnnual'>
): number {
  const balance = getInvoiceBalanceCents(invoice);
  if (balance <= 0 || invoice.lateFeeRateAnnual <= 0) return 0;
  const overdueDays = getInvoiceDaysOverdue(invoice);
  if (overdueDays <= 0) return 0;
  return Math.round(balance * (invoice.lateFeeRateAnnual / 100) * (overdueDays / 365));
}

export type AgingBucket = 'current' | '1-30' | '31-60' | '61+';

export function getAgingBucket(invoice: Pick<InvoiceRecord, 'dueDate' | 'status'>): AgingBucket {
  const overdue = getInvoiceDaysOverdue(invoice);
  if (overdue <= 0) return 'current';
  if (overdue <= 30) return '1-30';
  if (overdue <= 60) return '31-60';
  return '61+';
}

export function getEffectiveStatusLabel(status: InvoiceStatus, daysOverdue: number): string {
  if (status === 'paid') return 'Paid';
  if (status === 'written_off') return 'Written off';
  if (status === 'draft') return 'Draft';
  if (status === 'payment_plan') return 'Payment plan';
  if (daysOverdue > 0 || status === 'overdue') return `Overdue ${daysOverdue > 0 ? `${daysOverdue}d` : ''}`.trim();
  return 'Sent';
}

export function buildInstallmentSchedule(
  balanceCents: number,
  installmentsCount: number,
  startDateIso: string = todayIsoDate()
): { index: number; dueDate: string; amountCents: number }[] {
  if (installmentsCount < 2 || balanceCents <= 0) return [];
  const base = Math.floor(balanceCents / installmentsCount);
  const remainder = balanceCents - base * installmentsCount;
  return Array.from({ length: installmentsCount }, (_, idx) => ({
    index: idx + 1,
    dueDate: addDaysIso(startDateIso, (idx + 1) * 30),
    amountCents: idx === 0 ? base + remainder : base,
  }));
}

export function calculateCashRecoveryProjection(params: {
  monthlyBillings: number;
  overduePercent: number;
  annualLateFeeApr: number;
  redundantMonthlySaas: number;
}) {
  const overdueVolume = params.monthlyBillings * (params.overduePercent / 100);
  const annualOverdueExposure = overdueVolume * 12;
  const conservativeRecoveredCash = annualOverdueExposure * 0.42;
  const lateFeeLeverage = annualOverdueExposure * (params.annualLateFeeApr / 100) * (45 / 365);
  const annualSaasSavings = params.redundantMonthlySaas * 12;
  const totalAnnualImpact = conservativeRecoveredCash + annualSaasSavings;
  return {
    overdueVolume,
    annualOverdueExposure,
    conservativeRecoveredCash,
    lateFeeLeverage,
    annualSaasSavings,
    totalAnnualImpact,
  };
}

export function calculateGenZDrainProjection(params: {
  monthlySubs: number;
  unpaidFriendSplits: number;
  weeklyImpulseDelivery: number;
}) {
  const annualSubs = params.monthlySubs * 12;
  const recoverableSubs = Math.round(annualSubs * 0.45);
  const annualUnpaidSplits = params.unpaidFriendSplits * 6;
  const annualDeliveryCut = Math.round(params.weeklyImpulseDelivery * 52 * 0.35);
  const totalBackInPocket = recoverableSubs + annualUnpaidSplits + annualDeliveryCut;
  const flightsEquivalent = Math.max(0, Math.floor(totalBackInPocket / 420));
  const concertPasses = Math.max(0, Math.floor(totalBackInPocket / 260));
  return {
    annualSubs,
    recoverableSubs,
    annualUnpaidSplits,
    annualDeliveryCut,
    totalBackInPocket,
    flightsEquivalent,
    concertPasses,
  };
}
