import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight } from 'lucide-react';
import {
  formatMoney,
  getAccruedLateFeeCents,
  getAgingBucket,
  getEffectiveStatusLabel,
  getInvoiceBalanceCents,
  getInvoiceDaysOverdue,
} from '../lib/finance';
import type { ExpenseRecord, InvoiceRecord } from '../lib/types';
import type { Currency } from '../lib/validation';

interface OverviewTabProps {
  currency: Currency;
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  hasSampleSeeded: boolean;
  seeding: boolean;
  onLoadSample: () => void;
  onOpenInvoice: (invoice: InvoiceRecord) => void;
  onNavigate: (tab: 'invoices' | 'clients' | 'expenses' | 'settings') => void;
}

export function OverviewTab({
  currency,
  invoices,
  expenses,
  hasSampleSeeded,
  seeding,
  onLoadSample,
  onOpenInvoice,
  onNavigate,
}: OverviewTabProps) {
  const openInvoices = invoices.filter((i) => i.status !== 'paid' && i.status !== 'written_off');
  const outstandingCents = openInvoices.reduce((sum, i) => sum + getInvoiceBalanceCents(i), 0);
  const overdue30PlusCents = openInvoices
    .filter((i) => getInvoiceDaysOverdue(i) > 30)
    .reduce((sum, i) => sum + getInvoiceBalanceCents(i), 0);
  const accruedFeesCents = openInvoices.reduce((sum, i) => sum + getAccruedLateFeeCents(i), 0);
  const collectedCents = invoices.reduce((sum, i) => sum + i.amountPaidCents, 0);

  const leakAnnualSavingsCents = expenses
    .filter((e) => e.status === 'canceled' || e.utilization === 'redundant')
    .reduce((sum, e) => sum + e.monthlyCostCents * 12, 0);

  const bucketTotals = {
    current: 0,
    '1-30': 0,
    '31-60': 0,
    '61+': 0,
  };
  openInvoices.forEach((inv) => {
    bucketTotals[getAgingBucket(inv)] += Math.round(getInvoiceBalanceCents(inv) / 100);
  });

  const agingChartData = [
    { name: 'Current', amount: bucketTotals.current, color: '#0F5132' },
    { name: '1–30d late', amount: bucketTotals['1-30'], color: '#B45309' },
    { name: '31–60d late', amount: bucketTotals['31-60'], color: '#C2410C' },
    { name: '61+d late', amount: bucketTotals['61+'], color: '#B91C1C' },
  ];

  const urgentQueue = [...openInvoices]
    .sort((a, b) => getInvoiceDaysOverdue(b) - getInvoiceDaysOverdue(a))
    .slice(0, 6);

  if (invoices.length === 0 && expenses.length === 0) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 lg:p-14 text-center max-w-xl mx-auto mt-6">
        <h2 className="font-display text-2xl font-bold text-[#090D12] tracking-tight mb-3">
          Your money-back tracker is ready.
        </h2>
        <p className="text-sm text-[#475569] leading-relaxed mb-8">
          Add your first roommate split, trip IOU, or forgotten free trial—or load sample data (roommate bills, weekend trip, photo gig, and sneaky trials) to try everything in one click.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            Add First Split
          </button>
          {!hasSampleSeeded && (
            <button
              type="button"
              disabled={seeding}
              onClick={onLoadSample}
              className="px-5 py-2.5 text-sm font-medium text-[#090D12] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#FAFBF9] transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {seeding ? 'Loading sample...' : 'Load Sample Data'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Hairline KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 border border-[#E2E8F0] rounded-xl bg-white divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] overflow-hidden">
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Outstanding balance</p>
          <p className="font-mono text-xl font-semibold text-[#0B1220] tabular-nums mt-1">
            {formatMoney(outstandingCents, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Overdue 30+ days</p>
          <p className="font-mono text-xl font-semibold text-[#B91C1C] tabular-nums mt-1">
            {formatMoney(overdue30PlusCents, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Accrued late fees</p>
          <p className="font-mono text-xl font-semibold text-[#B45309] tabular-nums mt-1">
            {formatMoney(accruedFeesCents, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Collected cash</p>
          <p className="font-mono text-xl font-semibold text-[#0F5132] tabular-nums mt-1">
            {formatMoney(collectedCents, currency)}
          </p>
        </div>
        <div className="p-5 col-span-2 lg:col-span-1">
          <p className="text-xs text-[#64748B]">Annual leak savings</p>
          <p className="font-mono text-xl font-semibold text-[#0F5132] tabular-nums mt-1">
            {formatMoney(leakAnnualSavingsCents, currency)}
          </p>
        </div>
      </div>

      {/* Main Split: Aging Chart + Urgent Recovery Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1220]">Receivables aging</h2>
              <p className="text-xs text-[#64748B] mt-0.5">Open balance grouped by days overdue</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('invoices')}
              className="text-xs font-medium text-[#0B1220] hover:underline whitespace-nowrap"
            >
              All invoices
            </button>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={agingChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value) => [`$${Number(value).toLocaleString()}`, 'Open balance']}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="amount" radius={[6, 6, 0, 0]}>
                  {agingChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1220]">Priority recovery queue</h2>
              <p className="text-xs text-[#64748B] mt-0.5">Oldest unpaid balances ranked first</p>
            </div>
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              {openInvoices.length} open
            </span>
          </div>

          {urgentQueue.length === 0 ? (
            <p className="px-6 py-10 text-sm text-[#64748B] text-center">
              All invoices are settled. No overdue recovery actions pending.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                  <tr>
                    <th className="text-left font-medium px-6 py-2.5">Client</th>
                    <th className="text-left font-medium px-4 py-2.5">Status</th>
                    <th className="text-right font-medium px-4 py-2.5">Balance</th>
                    <th className="text-right font-medium px-6 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {urgentQueue.map((inv) => {
                    const days = getInvoiceDaysOverdue(inv);
                    const bal = getInvoiceBalanceCents(inv);
                    return (
                      <tr key={inv.id} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="px-6 py-3">
                          <p className="font-medium text-[#0B1220]">{inv.clientName}</p>
                          <p className="font-mono text-xs text-[#64748B]">{inv.invoiceNumber} · Due {inv.dueDate}</p>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                          <span className={days > 30 ? 'text-[#B91C1C]' : days > 0 ? 'text-[#B45309]' : 'text-[#475569]'}>
                            {getEffectiveStatusLabel(inv.status, days)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-[#0B1220] tabular-nums whitespace-nowrap">
                          {formatMoney(bal, inv.currency)}
                        </td>
                        <td className="px-6 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenInvoice(inv)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#0F5132] hover:underline whitespace-nowrap"
                          >
                            Manage
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
