import { useState } from 'react';
import { Download, Plus, Search, X } from 'lucide-react';
import {
  addDaysIso,
  formatMoney,
  getAccruedLateFeeCents,
  getEffectiveStatusLabel,
  getInvoiceBalanceCents,
  getInvoiceDaysOverdue,
  todayIsoDate,
} from '../lib/finance';
import { createInvoice } from '../lib/store';
import type { BusinessProfile, ClientRecord, InvoiceRecord } from '../lib/types';
import {
  CURRENCIES,
  LIMITS,
  PATTERNS,
  downloadCsv,
  parseCurrencyToCents,
  type Currency,
} from '../lib/validation';

interface InvoicesTabProps {
  uid: string;
  profile: BusinessProfile | null;
  clients: ClientRecord[];
  invoices: InvoiceRecord[];
  onCreated: (invoice: InvoiceRecord) => void;
  onOpenInvoice: (invoice: InvoiceRecord) => void;
  onGoToClients: () => void;
}

type StatusFilter = 'all' | 'overdue' | 'sent' | 'payment_plan' | 'draft' | 'closed';

export function InvoicesTab({
  uid,
  profile,
  clients,
  invoices,
  onCreated,
  onOpenInvoice,
  onGoToClients,
}: InvoicesTabProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const activeClients = clients.filter((c) => c.status === 'active');
  const defaultTerms = profile?.defaultPaymentTermsDays ?? 30;
  const [clientId, setClientId] = useState(activeClients[0]?.id || '');
  const [invoiceNumber, setInvoiceNumber] = useState(`INV-${new Date().getFullYear()}-${String(invoices.length + 101)}`);
  const [description, setDescription] = useState('');
  const [currency, setCurrency] = useState<Currency>(profile?.defaultCurrency || 'USD');
  const [amountStr, setAmountStr] = useState('');
  const [lateFeeRate, setLateFeeRate] = useState(String(profile?.defaultLateFeeRate ?? 18));
  const [issueDate, setIssueDate] = useState(todayIsoDate());
  const [dueDate, setDueDate] = useState(addDaysIso(todayIsoDate(), defaultTerms));
  const [initialStatus, setInitialStatus] = useState<'sent' | 'draft' | 'overdue'>('sent');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = invoices
    .filter((inv) => {
      const days = getInvoiceDaysOverdue(inv);
      if (filter === 'overdue') return (inv.status === 'overdue' || days > 0) && inv.status !== 'paid' && inv.status !== 'written_off';
      if (filter === 'sent') return inv.status === 'sent' && days === 0;
      if (filter === 'payment_plan') return inv.status === 'payment_plan';
      if (filter === 'draft') return inv.status === 'draft';
      if (filter === 'closed') return inv.status === 'paid' || inv.status === 'written_off';
      return true;
    })
    .filter((inv) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        inv.clientName.toLowerCase().includes(q) ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.description.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => getInvoiceDaysOverdue(b) - getInvoiceDaysOverdue(a));

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const chosenClient = activeClients.find((c) => c.id === clientId);
    if (!chosenClient) {
      setFormError('Select an active client first.');
      return;
    }
    const cleanNum = invoiceNumber.trim();
    if (!PATTERNS.invoiceNumber.test(cleanNum)) {
      setFormError('Invoice number may only contain letters, numbers, dashes, underscores, or slashes.');
      return;
    }
    const cents = parseCurrencyToCents(amountStr);
    if (cents < LIMITS.minAmountCents || cents > LIMITS.maxAmountCents) {
      setFormError('Invoice amount must be at least $1.00.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createInvoice(uid, {
        clientId: chosenClient.id,
        clientName: chosenClient.company || chosenClient.name,
        invoiceNumber: cleanNum,
        description,
        currency,
        amountCents: cents,
        lateFeeRateAnnual: Math.max(0, Math.min(36, Number(lateFeeRate) || 0)),
        issueDate,
        dueDate,
        status: initialStatus,
      });
      onCreated(created);
      setShowCreate(false);
      setDescription('');
      setAmountStr('');
      setInvoiceNumber(`INV-${new Date().getFullYear()}-${String(invoices.length + 102)}`);
    } catch {
      setFormError('Could not save invoice. Verify all fields and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `cleardue-invoices-${todayIsoDate()}.csv`,
      ['Invoice #', 'Client', 'Description', 'Currency', 'Total', 'Paid', 'Balance', 'Accrued Late Fee', 'Issue Date', 'Due Date', 'Status', 'Stage'],
      filtered.map((inv) => [
        inv.invoiceNumber,
        inv.clientName,
        inv.description,
        inv.currency,
        (inv.amountCents / 100).toFixed(2),
        (inv.amountPaidCents / 100).toFixed(2),
        (getInvoiceBalanceCents(inv) / 100).toFixed(2),
        (getAccruedLateFeeCents(inv) / 100).toFixed(2),
        inv.issueDate,
        inv.dueDate,
        getEffectiveStatusLabel(inv.status, getInvoiceDaysOverdue(inv)),
        inv.escalationStage,
      ])
    );
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
          {(
            [
              ['all', 'All'],
              ['overdue', 'Overdue'],
              ['payment_plan', 'Payment Plan'],
              ['sent', 'Sent'],
              ['draft', 'Draft'],
              ['closed', 'Closed'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === key
                  ? 'bg-white text-[#0B1220] shadow-xs'
                  : 'text-[#475569] hover:text-[#0B1220]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 md:w-56">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search splits & IOUs..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-[#E2E8F0] rounded-lg bg-white text-[#090D12]"
            />
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#090D12] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#FAFBF9] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeClients.length === 0) {
                onGoToClients();
                return;
              }
              setClientId(activeClients[0].id);
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Split
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#0B1220] mb-1">No invoices match this view</p>
            <p className="text-xs text-[#64748B]">
              {activeClients.length === 0
                ? 'Add a client first, then issue your first invoice.'
                : 'Adjust your search filter or create a new invoice.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                <tr>
                  <th className="text-left font-medium px-6 py-3">Invoice</th>
                  <th className="text-left font-medium px-4 py-3">Client</th>
                  <th className="text-left font-medium px-4 py-3">Due date</th>
                  <th className="text-left font-medium px-4 py-3">Status</th>
                  <th className="text-right font-medium px-4 py-3">Balance</th>
                  <th className="text-right font-medium px-4 py-3">Late fee</th>
                  <th className="text-right font-medium px-6 py-3">Notice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((inv) => {
                  const days = getInvoiceDaysOverdue(inv);
                  const balance = getInvoiceBalanceCents(inv);
                  const fee = getAccruedLateFeeCents(inv);
                  const statusText = getEffectiveStatusLabel(inv.status, days);
                  const statusClass =
                    inv.status === 'paid'
                      ? 'text-[#0F5132]'
                      : inv.status === 'written_off'
                        ? 'text-[#64748B]'
                        : days > 30
                          ? 'text-[#B91C1C]'
                          : days > 0 || inv.status === 'overdue'
                            ? 'text-[#B45309]'
                            : 'text-[#334155]';

                  return (
                    <tr
                      key={inv.id}
                      onClick={() => onOpenInvoice(inv)}
                      className="hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                    >
                      <td className="px-6 py-3.5 font-mono text-xs font-medium text-[#0B1220] whitespace-nowrap">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-[#0B1220]">{inv.clientName}</p>
                        <p className="text-xs text-[#64748B] truncate max-w-[240px]">{inv.description}</p>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                        {inv.dueDate}
                      </td>
                      <td className={`px-4 py-3.5 text-xs font-medium whitespace-nowrap ${statusClass}`}>
                        {statusText}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-semibold text-[#0B1220] tabular-nums whitespace-nowrap">
                        {formatMoney(balance, inv.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                        {fee > 0 ? formatMoney(fee, inv.currency) : '—'}
                      </td>
                      <td className="px-6 py-3.5 text-right font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                        {inv.escalationStage > 0 ? `Stage ${inv.escalationStage}` : 'None'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Invoice Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-white border border-[#E2E8F0] rounded-xl overflow-hidden my-8">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#0B1220]">New invoice</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 text-[#64748B] hover:text-[#0B1220]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-6 space-y-4">
              {formError && (
                <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2" role="alert">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="inv-client" className="block text-xs font-medium text-[#475569] mb-1">
                    Client
                  </label>
                  <select
                    id="inv-client"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                    required
                  >
                    {activeClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.company ? `${c.company} (${c.name})` : c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="inv-num" className="block text-xs font-medium text-[#475569] mb-1">
                    Invoice number
                  </label>
                  <input
                    id="inv-num"
                    type="text"
                    maxLength={LIMITS.invoiceNumber}
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="inv-desc" className="block text-xs font-medium text-[#475569] mb-1">
                  Line item / scope description
                </label>
                <input
                  id="inv-desc"
                  type="text"
                  maxLength={LIMITS.description}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Monthly advisory retainer — Q4"
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="inv-amount" className="block text-xs font-medium text-[#475569] mb-1">
                    Amount
                  </label>
                  <input
                    id="inv-amount"
                    type="text"
                    inputMode="decimal"
                    value={amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                    placeholder="2500.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="inv-curr" className="block text-xs font-medium text-[#475569] mb-1">
                    Currency
                  </label>
                  <select
                    id="inv-curr"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as Currency)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="inv-apr" className="block text-xs font-medium text-[#475569] mb-1">
                    Late-fee APR (%)
                  </label>
                  <input
                    id="inv-apr"
                    type="number"
                    min={0}
                    max={36}
                    step="0.5"
                    value={lateFeeRate}
                    onChange={(e) => setLateFeeRate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="inv-issue" className="block text-xs font-medium text-[#475569] mb-1">
                    Issue date
                  </label>
                  <input
                    id="inv-issue"
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="inv-due" className="block text-xs font-medium text-[#475569] mb-1">
                    Due date
                  </label>
                  <input
                    id="inv-due"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="inv-status" className="block text-xs font-medium text-[#475569] mb-1">
                    Initial status
                  </label>
                  <select
                    id="inv-status"
                    value={initialStatus}
                    onChange={(e) => setInitialStatus(e.target.value as 'sent' | 'draft' | 'overdue')}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                  >
                    <option value="sent">Sent</option>
                    <option value="draft">Draft</option>
                    <option value="overdue">Already Overdue</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0B1220]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0A3C24] transition-colors disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : 'Save Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
