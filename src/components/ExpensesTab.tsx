import { useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Plus, Trash2, X } from 'lucide-react';
import { addDaysIso, formatMoney, todayIsoDate } from '../lib/finance';
import { createExpense, deleteExpense, updateExpense } from '../lib/store';
import type { ExpenseRecord } from '../lib/types';
import {
  EXPENSE_CATEGORIES,
  LIMITS,
  parseCurrencyToCents,
  type BillingCycle,
  type Currency,
  type ExpenseCategory,
  type ExpenseUtilization,
} from '../lib/validation';

interface ExpensesTabProps {
  uid: string;
  currency: Currency;
  expenses: ExpenseRecord[];
  onCreated: (expense: ExpenseRecord) => void;
  onUpdated: (expenseId: string, patch: Partial<ExpenseRecord>) => void;
  onDeleted: (expenseId: string) => void;
}

export function ExpensesTab({
  uid,
  currency,
  expenses,
  onCreated,
  onUpdated,
  onDeleted,
}: ExpensesTabProps) {
  const [showModal, setShowModal] = useState(false);
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('software');
  const [costStr, setCostStr] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [renewalDate, setRenewalDate] = useState(addDaysIso(todayIsoDate(), 30));
  const [utilization, setUtilization] = useState<ExpenseUtilization>('review');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeMonthlyCents = expenses
    .filter((e) => e.status !== 'canceled')
    .reduce((sum, e) => sum + e.monthlyCostCents, 0);
  const redundantAnnualCents = expenses
    .filter((e) => e.status === 'canceled' || e.utilization === 'redundant')
    .reduce((sum, e) => sum + e.monthlyCostCents * 12, 0);
  const reviewCount = expenses.filter((e) => e.utilization === 'review' && e.status !== 'canceled').length;

  const categoryMap: Record<string, number> = {};
  expenses
    .filter((e) => e.status !== 'canceled')
    .forEach((e) => {
      categoryMap[e.category] = (categoryMap[e.category] || 0) + Math.round(e.monthlyCostCents / 100);
    });
  const chartData = Object.entries(categoryMap)
    .map(([name, amount]) => ({ name: name.charAt(0).toUpperCase() + name.slice(1), amount }))
    .sort((a, b) => b.amount - a.amount);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cents = parseCurrencyToCents(costStr);
    if (!vendor.trim() || cents <= 0) {
      setError('Enter a vendor name and a positive monthly cost.');
      return;
    }
    setBusy(true);
    try {
      const created = await createExpense(uid, {
        vendor,
        category,
        monthlyCostCents: cents,
        billingCycle: cycle,
        renewalDate,
        utilization,
        notes,
      });
      onCreated(created);
      setShowModal(false);
      setVendor('');
      setCostStr('');
      setNotes('');
    } catch {
      setError('Could not save expense.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCancel(exp: ExpenseRecord) {
    const nextStatus = exp.status === 'canceled' ? 'active' : 'canceled';
    try {
      await updateExpense(exp.id, {
        vendor: exp.vendor,
        category: exp.category,
        monthlyCostCents: exp.monthlyCostCents,
        billingCycle: exp.billingCycle,
        renewalDate: exp.renewalDate,
        utilization: exp.utilization,
        status: nextStatus,
        notes: exp.notes,
      });
      onUpdated(exp.id, { status: nextStatus });
    } catch {
      setError('Could not update expense status.');
    }
  }

  async function handleChangeUtil(exp: ExpenseRecord, nextUtil: ExpenseUtilization) {
    const nextStatus = exp.status === 'canceled' ? 'canceled' : nextUtil === 'redundant' ? 'flagged' : 'active';
    try {
      await updateExpense(exp.id, {
        vendor: exp.vendor,
        category: exp.category,
        monthlyCostCents: exp.monthlyCostCents,
        billingCycle: exp.billingCycle,
        renewalDate: exp.renewalDate,
        utilization: nextUtil,
        status: nextStatus,
        notes: exp.notes,
      });
      onUpdated(exp.id, { utilization: nextUtil, status: nextStatus });
    } catch {
      setError('Could not update utilization tag.');
    }
  }

  async function handleDelete(expId: string) {
    try {
      await deleteExpense(expId);
      onDeleted(expId);
    } catch {
      setError('Could not delete expense.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-[#E2E8F0] rounded-xl bg-white divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Monthly subscriptions</p>
          <p className="font-mono text-2xl font-semibold text-[#090D12] tabular-nums mt-1">
            {formatMoney(activeMonthlyCents, currency)}
            <span className="text-xs font-normal text-[#64748B]"> / mo</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Saved by cutting trials</p>
          <p className="font-mono text-2xl font-semibold text-[#0B6B45] tabular-nums mt-1">
            {formatMoney(redundantAnnualCents, currency)}
            <span className="text-xs font-normal text-[#64748B]"> / yr</span>
          </p>
        </div>
        <div className="p-5 flex items-center justify-between">
          <div>
            <p className="text-xs text-[#64748B]">Check before renewing</p>
            <p className="font-mono text-2xl font-semibold text-[#B45309] tabular-nums mt-1">{reviewCount}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Sub
          </button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5" role="alert">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          {expenses.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <p className="text-sm font-medium text-[#0B1220] mb-1">No recurring costs logged yet</p>
              <p className="text-xs text-[#64748B]">Track subscriptions, hosting, and retainers to identify instant cash savings.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                  <tr>
                    <th className="text-left font-medium px-6 py-3">Vendor</th>
                    <th className="text-left font-medium px-4 py-3">Classification</th>
                    <th className="text-right font-medium px-4 py-3">Monthly</th>
                    <th className="text-right font-medium px-6 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-6 py-3.5">
                        <p className={`font-medium ${exp.status === 'canceled' ? 'line-through text-[#64748B]' : 'text-[#0B1220]'}`}>
                          {exp.vendor}
                        </p>
                        <p className="text-xs text-[#64748B]">
                          {exp.category} · Renewal {exp.renewalDate}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <select
                          aria-label={`Classification for ${exp.vendor}`}
                          value={exp.utilization}
                          onChange={(e) => handleChangeUtil(exp, e.target.value as ExpenseUtilization)}
                          className={`text-xs font-medium bg-transparent border border-[#E2E8F0] rounded-md px-2 py-1 ${
                            exp.utilization === 'redundant'
                              ? 'text-[#B91C1C]'
                              : exp.utilization === 'review'
                                ? 'text-[#B45309]'
                                : 'text-[#0F5132]'
                          }`}
                        >
                          <option value="essential">Essential</option>
                          <option value="review">Review</option>
                          <option value="redundant">Redundant</option>
                        </select>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-semibold text-[#0B1220] tabular-nums whitespace-nowrap">
                        {formatMoney(exp.monthlyCostCents, currency)}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleToggleCancel(exp)}
                            className="text-xs font-medium text-[#475569] hover:text-[#0B1220]"
                          >
                            {exp.status === 'canceled' ? 'Restore' : 'Mark Canceled'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(exp.id)}
                            aria-label="Delete expense"
                            className="text-[#64748B] hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <section className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-xl p-6">
          <h2 className="font-display text-base font-bold text-[#0B1220] mb-1">Spend by category</h2>
          <p className="text-xs text-[#64748B] mb-5">Active monthly commitments</p>
          {chartData.length === 0 ? (
            <p className="text-xs text-[#64748B] py-10 text-center">No active expenses to chart.</p>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" width={82} tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => [`$${Number(val).toLocaleString()}/mo`, 'Spend']}
                    contentStyle={{ borderRadius: '8px', border: '1px solid #E2E8F0', fontSize: '12px' }}
                  />
                  <Bar dataKey="amount" fill="#0B1220" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#0B1220]">Add recurring expense</h2>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 text-[#64748B] hover:text-[#0B1220]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdd} className="p-6 space-y-4">
              <div>
                <label htmlFor="exp-vendor" className="block text-xs font-medium text-[#475569] mb-1">Vendor</label>
                <input
                  id="exp-vendor"
                  type="text"
                  maxLength={LIMITS.vendor}
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="exp-cat" className="block text-xs font-medium text-[#475569] mb-1">Category</label>
                  <select
                    id="exp-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="exp-cost" className="block text-xs font-medium text-[#475569] mb-1">
                    Monthly equivalent ({currency})
                  </label>
                  <input
                    id="exp-cost"
                    type="text"
                    inputMode="decimal"
                    value={costStr}
                    onChange={(e) => setCostStr(e.target.value)}
                    placeholder="199.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="exp-cycle" className="block text-xs font-medium text-[#475569] mb-1">Cycle</label>
                  <select
                    id="exp-cycle"
                    value={cycle}
                    onChange={(e) => setCycle(e.target.value as BillingCycle)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="annual">Annual</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="exp-renew" className="block text-xs font-medium text-[#475569] mb-1">Renewal date</label>
                  <input
                    id="exp-renew"
                    type="date"
                    value={renewalDate}
                    onChange={(e) => setRenewalDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="exp-util" className="block text-xs font-medium text-[#475569] mb-1">Utilization</label>
                  <select
                    id="exp-util"
                    value={utilization}
                    onChange={(e) => setUtilization(e.target.value as ExpenseUtilization)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                  >
                    <option value="essential">Essential</option>
                    <option value="review">Review</option>
                    <option value="redundant">Redundant</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="exp-notes" className="block text-xs font-medium text-[#475569] mb-1">Notes</label>
                <input
                  id="exp-notes"
                  type="text"
                  maxLength={LIMITS.expenseNotes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Unused seats, replacement tool..."
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                />
              </div>
              <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-[#475569]">Cancel</button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0A3C24] disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
