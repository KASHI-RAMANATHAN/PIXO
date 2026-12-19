import { useEffect, useState } from 'react';
import { Check, Copy, Printer, X } from 'lucide-react';
import {
  buildInstallmentSchedule,
  formatMoney,
  getAccruedLateFeeCents,
  getEffectiveStatusLabel,
  getInvoiceBalanceCents,
  getInvoiceDaysOverdue,
  todayIsoDate,
} from '../lib/finance';
import { generateNoticeDraft, NOTICE_STAGES, type NoticeToneMode } from '../lib/notices';
import {
  configurePaymentPlan,
  deleteDraftInvoice,
  fetchInvoiceNotices,
  fetchInvoicePayments,
  logRecoveryNotice,
  recordInvoicePayment,
  updateInvoiceStatus,
} from '../lib/store';
import type {
  BusinessProfile,
  ClientRecord,
  InvoiceRecord,
  PaymentRecord,
  RecoveryNoticeRecord,
} from '../lib/types';
import {
  LIMITS,
  PAYMENT_METHODS,
  parseCurrencyToCents,
  type NoticeChannel,
  type PaymentMethod,
} from '../lib/validation';

interface InvoiceDetailModalProps {
  uid: string;
  invoice: InvoiceRecord;
  client?: ClientRecord;
  profile: BusinessProfile | null;
  onClose: () => void;
  onUpdated: (invoiceId: string, patch: Partial<InvoiceRecord>) => void;
  onDeleted: (invoiceId: string) => void;
}

export function InvoiceDetailModal({
  uid,
  invoice,
  client,
  profile,
  onClose,
  onUpdated,
  onDeleted,
}: InvoiceDetailModalProps) {
  const [tab, setTab] = useState<'summary' | 'notice' | 'payments' | 'plan'>('summary');
  const [notices, setNotices] = useState<RecoveryNoticeRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Payment form state
  const balance = getInvoiceBalanceCents(invoice);
  const lateFee = getAccruedLateFeeCents(invoice);
  const daysOverdue = getInvoiceDaysOverdue(invoice);
  const isTerminal = invoice.status === 'paid' || invoice.status === 'written_off';

  const [payAmount, setPayAmount] = useState((balance / 100).toFixed(2));
  const [payMethod, setPayMethod] = useState<PaymentMethod>('ach');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payRef, setPayRef] = useState('');

  // Notice composer state
  const recommendedStage = (Math.min(4, Math.max(1, invoice.escalationStage + 1)) as 1 | 2 | 3 | 4);
  const [stage, setStage] = useState<1 | 2 | 3 | 4>(recommendedStage);
  const [toneMode, setToneMode] = useState<NoticeToneMode>(invoice.lateFeeRateAnnual > 0 ? 'hustle' : 'friends');
  const [channel, setChannel] = useState<NoticeChannel>('sms');
  const draft = generateNoticeDraft({ stage, invoice, client, profile, mode: toneMode });
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);

  // Payment plan state
  const [installments, setInstallments] = useState(invoice.installmentsCount >= 2 ? invoice.installmentsCount : 3);

  useEffect(() => {
    const nextDraft = generateNoticeDraft({ stage, invoice, client, profile, mode: toneMode });
    setSubject(nextDraft.subject);
    setBody(nextDraft.body);
  }, [stage, toneMode, invoice, client, profile]);

  useEffect(() => {
    let active = true;
    setLoadingHistory(true);
    Promise.all([fetchInvoiceNotices(uid, invoice.id), fetchInvoicePayments(uid, invoice.id)])
      .then(([ntc, pay]) => {
        if (!active) return;
        setNotices(ntc.sort((a, b) => b.stage - a.stage));
        setPayments(pay.sort((a, b) => b.paidDate.localeCompare(a.paidDate)));
      })
      .catch(() => {
        if (!active) return;
        setError('Could not load invoice history. Please try again.');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [uid, invoice.id]);

  async function handleCopyNotice() {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access unavailable. Select and copy the text manually.');
    }
  }

  async function handleLogNotice() {
    if (isTerminal) return;
    setBusy(true);
    setError(null);
    try {
      const sentDate = todayIsoDate();
      const created = await logRecoveryNotice(uid, invoice, {
        stage,
        channel,
        subject,
        body,
        sentDateIso: sentDate,
      });
      setNotices((prev) => [created, ...prev]);
      const nextStatus =
        invoice.status === 'payment_plan'
          ? 'payment_plan'
          : stage >= 2
            ? 'overdue'
            : 'sent';
      onUpdated(invoice.id, {
        escalationStage: Math.max(invoice.escalationStage, stage),
        lastNoticeSentAt: sentDate,
        status: nextStatus,
      });
    } catch {
      setError('Failed to log notice. Please verify your connection and retry.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (isTerminal) return;
    const cents = parseCurrencyToCents(payAmount);
    if (cents <= 0 || cents > balance) {
      setError(`Payment must be between $0.01 and ${formatMoney(balance, invoice.currency)}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await recordInvoicePayment(uid, invoice, {
        amountCents: cents,
        method: payMethod,
        paidDate: payDate,
        reference: payRef,
      });
      setPayments((prev) => [result.payment, ...prev]);
      onUpdated(invoice.id, {
        amountPaidCents: result.newAmountPaidCents,
        status: result.newStatus,
      });
      const nextBalance = Math.max(0, invoice.amountCents - result.newAmountPaidCents);
      setPayAmount((nextBalance / 100).toFixed(2));
      setPayRef('');
    } catch {
      setError('Failed to record payment. Please retry.');
    } finally {
      setBusy(false);
    }
  }

  async function handleActivatePlan() {
    if (isTerminal || balance <= 0) return;
    setBusy(true);
    setError(null);
    try {
      await configurePaymentPlan(invoice.id, installments);
      onUpdated(invoice.id, {
        status: 'payment_plan',
        installmentsCount: installments,
      });
    } catch {
      setError('Failed to save payment plan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(next: 'sent' | 'overdue' | 'written_off') {
    if (isTerminal) return;
    setBusy(true);
    setError(null);
    try {
      await updateInvoiceStatus(invoice.id, next);
      onUpdated(invoice.id, { status: next });
    } catch {
      setError('Failed to update invoice status.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDraft() {
    setBusy(true);
    setError(null);
    try {
      await deleteDraftInvoice(invoice.id);
      onDeleted(invoice.id);
      onClose();
    } catch {
      setError('Only unpaid draft invoices can be deleted.');
    } finally {
      setBusy(false);
    }
  }

  const schedule = buildInstallmentSchedule(balance, installments);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-white border border-[#E2E8F0] rounded-xl overflow-hidden my-8">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs text-[#64748B] font-mono mb-1">
              {invoice.invoiceNumber} · {getEffectiveStatusLabel(invoice.status, daysOverdue)}
            </p>
            <h2 className="font-display text-xl font-bold text-[#0B1220]">
              {invoice.clientName}
            </h2>
            <p className="text-sm text-[#475569] mt-0.5">{invoice.description}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="p-2 text-[#475569] hover:text-[#0B1220] border border-[#E2E8F0] rounded-lg transition-colors"
              aria-label="Print statement"
              title="Print statement"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[#475569] hover:text-[#0B1220] border border-[#E2E8F0] rounded-lg transition-colors"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Numeric Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] bg-[#F8FAFC] border-b border-[#E2E8F0]">
          <div className="px-5 py-3.5">
            <p className="text-xs text-[#64748B]">Invoice total</p>
            <p className="font-mono text-sm font-semibold text-[#0B1220] tabular-nums mt-0.5">
              {formatMoney(invoice.amountCents, invoice.currency)}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs text-[#64748B]">Paid to date</p>
            <p className="font-mono text-sm font-semibold text-[#0F5132] tabular-nums mt-0.5">
              {formatMoney(invoice.amountPaidCents, invoice.currency)}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs text-[#64748B]">Balance due</p>
            <p className="font-mono text-sm font-semibold text-[#0B1220] tabular-nums mt-0.5">
              {formatMoney(balance, invoice.currency)}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs text-[#64748B]">Accrued fee ({invoice.lateFeeRateAnnual}% APR)</p>
            <p className="font-mono text-sm font-semibold text-[#B91C1C] tabular-nums mt-0.5">
              {formatMoney(lateFee, invoice.currency)}
            </p>
          </div>
        </div>

        {/* Segmented Tab Bar */}
        <div className="px-6 py-3 border-b border-[#E2E8F0] flex items-center gap-1 overflow-x-auto no-print">
          {(
            [
              ['summary', 'Statement'],
              ['notice', 'Recovery Notice'],
              ['payments', `Payments (${payments.length})`],
              ['plan', 'Payment Plan'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === key
                  ? 'bg-[#0B1220] text-white'
                  : 'text-[#475569] hover:text-[#0B1220] hover:bg-[#F1F5F9]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="p-6 max-h-[60vh] overflow-y-auto">
          {error && (
            <p className="mb-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5" role="alert">
              {error}
            </p>
          )}

          {tab === 'summary' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
                <div>
                  <p className="text-xs text-[#64748B] mb-1">Issued by</p>
                  <p className="font-medium text-[#0B1220]">{profile?.businessName || 'Your Business'}</p>
                  <p className="text-[#475569]">{profile?.contactEmail || 'Set contact email in Settings'}</p>
                  {profile?.taxId && <p className="text-xs font-mono text-[#64748B] mt-1">Tax ID: {profile.taxId}</p>}
                </div>
                <div>
                  <p className="text-xs text-[#64748B] mb-1">Billed to</p>
                  <p className="font-medium text-[#0B1220]">{invoice.clientName}</p>
                  {client?.name && <p className="text-[#475569]">{client.name}</p>}
                  {client?.email && <p className="text-[#475569]">{client.email}</p>}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-[#E2E8F0] text-sm">
                <div>
                  <p className="text-xs text-[#64748B]">Issue date</p>
                  <p className="font-mono text-[#0B1220] tabular-nums">{invoice.issueDate}</p>
                </div>
                <div>
                  <p className="text-xs text-[#64748B]">Due date</p>
                  <p className="font-mono text-[#0B1220] tabular-nums">{invoice.dueDate}</p>
                </div>
                <div>
                  <p className="text-xs text-[#64748B]">Escalation stage</p>
                  <p className="font-mono text-[#0B1220] tabular-nums">
                    Stage {invoice.escalationStage} / 4
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-[#E2E8F0]">
                <p className="text-xs text-[#64748B] mb-1.5">Remittance instructions</p>
                <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
                  {profile?.paymentInstructions || 'Add bank transfer, ACH, or wire instructions under Settings.'}
                </p>
              </div>

              {!isTerminal && (
                <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center gap-3 no-print">
                  {invoice.status === 'draft' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange('sent')}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#0B1220] rounded-lg hover:bg-[#1E293B] transition-colors disabled:opacity-60"
                    >
                      Mark Sent
                    </button>
                  )}
                  {(invoice.status === 'sent' || invoice.status === 'draft') && daysOverdue === 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange('overdue')}
                      className="px-4 py-2 text-xs font-medium text-[#B45309] border border-[#FDE68A] bg-[#FFFBEB] rounded-lg hover:bg-[#FEF3C7] transition-colors disabled:opacity-60"
                    >
                      Flag Overdue
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStatusChange('written_off')}
                    className="px-4 py-2 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-white rounded-lg hover:bg-[#FEF2F2] transition-colors disabled:opacity-60"
                  >
                    Write Off Balance
                  </button>
                  {invoice.status === 'draft' && invoice.amountPaidCents === 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleDeleteDraft}
                      className="ml-auto px-4 py-2 text-xs font-medium text-[#64748B] hover:text-[#B91C1C] transition-colors disabled:opacity-60"
                    >
                      Delete Draft
                    </button>
                  )}
                </div>
              )}

              {isTerminal && (
                <p className="text-xs text-[#64748B] pt-4 border-t border-[#E2E8F0]">
                  This invoice is closed ({invoice.status === 'paid' ? 'Paid in full' : 'Written off'}) and permanently locked against edits for audit integrity.
                </p>
              )}
            </div>
          )}

          {tab === 'notice' && (
            <div className="space-y-5">
              {isTerminal ? (
                <p className="text-sm text-[#475569]">
                  Recovery notices are disabled because this invoice is already closed.
                </p>
              ) : (
                <>
                  <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
                    <button
                      type="button"
                      onClick={() => setToneMode('friends')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        toneMode === 'friends' ? 'bg-white text-[#090D12] shadow-xs' : 'text-[#475569] hover:text-[#090D12]'
                      }`}
                    >
                      Friends & Roommates
                    </button>
                    <button
                      type="button"
                      onClick={() => setToneMode('hustle')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        toneMode === 'hustle' ? 'bg-white text-[#090D12] shadow-xs' : 'text-[#475569] hover:text-[#090D12]'
                      }`}
                    >
                      Side-Hustle / Client
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="notice-stage" className="block text-xs font-medium text-[#475569] mb-1.5">
                        Reminder vibe
                      </label>
                      <select
                        id="notice-stage"
                        value={stage}
                        onChange={(e) => setStage(Number(e.target.value) as 1 | 2 | 3 | 4)}
                        className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white text-[#090D12]"
                      >
                        {NOTICE_STAGES.map((spec) => (
                          <option key={spec.stage} value={spec.stage}>
                            {toneMode === 'friends' ? spec.label : spec.hustleLabel} ({spec.timing})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="notice-channel" className="block text-xs font-medium text-[#475569] mb-1.5">
                        Where you’re sending it
                      </label>
                      <select
                        id="notice-channel"
                        value={channel}
                        onChange={(e) => setChannel(e.target.value as NoticeChannel)}
                        className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white text-[#090D12]"
                      >
                        <option value="sms">Text / iMessage / WhatsApp</option>
                        <option value="email">Email</option>
                        <option value="portal">DM / Group Chat</option>
                        <option value="letter">Printed Note / Letter</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="notice-subject" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Subject
                    </label>
                    <input
                      id="notice-subject"
                      type="text"
                      maxLength={LIMITS.noticeSubject}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg text-[#0B1220]"
                    />
                  </div>

                  <div>
                    <label htmlFor="notice-body" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Notice text
                    </label>
                    <textarea
                      id="notice-body"
                      rows={9}
                      maxLength={LIMITS.noticeBody}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg text-[#0B1220] font-mono leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleCopyNotice}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#0B1220] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] transition-colors"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[#0F5132]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy Notice'}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !subject.trim() || !body.trim()}
                      onClick={handleLogNotice}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0A3C24] transition-colors disabled:opacity-60"
                    >
                      {busy ? 'Logging...' : 'Log Notice to Audit Trail'}
                    </button>
                  </div>
                </>
              )}

              <div className="pt-5 border-t border-[#E2E8F0]">
                <h3 className="text-xs font-semibold text-[#0B1220] mb-3">Logged notice history</h3>
                {loadingHistory ? (
                  <p className="text-xs text-[#64748B]">Loading history...</p>
                ) : notices.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No notices logged for this invoice yet.</p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg">
                    {notices.map((n) => (
                      <div key={n.id} className="p-3.5">
                        <p className="text-xs text-[#64748B] font-mono mb-1">
                          Stage {n.stage} · {n.channel}
                        </p>
                        <p className="text-sm font-medium text-[#0B1220]">{n.subject}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'payments' && (
            <div className="space-y-6">
              {!isTerminal && balance > 0 && (
                <form onSubmit={handleRecordPayment} className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-6 border-b border-[#E2E8F0]">
                  <div>
                    <label htmlFor="pay-amount" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Amount ({invoice.currency})
                    </label>
                    <input
                      id="pay-amount"
                      type="text"
                      inputMode="decimal"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-method" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Method
                    </label>
                    <select
                      id="pay-method"
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                      className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="pay-date" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Payment date
                    </label>
                    <input
                      id="pay-date"
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-ref" className="block text-xs font-medium text-[#475569] mb-1.5">
                      Reference / Check #
                    </label>
                    <input
                      id="pay-ref"
                      type="text"
                      maxLength={LIMITS.paymentReference}
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder="ACH trace or wire ID"
                      className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0A3C24] transition-colors disabled:opacity-60"
                    >
                      {busy ? 'Recording...' : 'Record Payment & Update Balance'}
                    </button>
                  </div>
                </form>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#0B1220] mb-3">Immutable payment ledger</h3>
                {loadingHistory ? (
                  <p className="text-xs text-[#64748B]">Loading payments...</p>
                ) : payments.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No payments recorded yet.</p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg">
                    {payments.map((p) => (
                      <div key={p.id} className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
                        <div>
                          <p className="font-mono text-xs text-[#64748B] tabular-nums">
                            {p.paidDate} · {p.method.toUpperCase()}
                            {p.reference ? ` · ${p.reference}` : ''}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-[#0F5132] tabular-nums">
                          +{formatMoney(p.amountCents, invoice.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'plan' && (
            <div className="space-y-5">
              <p className="text-sm text-[#475569] leading-relaxed">
                Break the remaining balance of <span className="font-mono font-semibold text-[#0B1220]">{formatMoney(balance, invoice.currency)}</span> into equal monthly installments so financially strained clients pay reliably instead of defaulting.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <label htmlFor="plan-count" className="text-xs font-medium text-[#475569]">
                  Number of installments
                </label>
                <select
                  id="plan-count"
                  value={installments}
                  disabled={isTerminal}
                  onChange={(e) => setInstallments(Number(e.target.value))}
                  className="px-3 py-1.5 text-sm font-mono border border-[#CBD5E1] rounded-lg bg-white"
                >
                  {[2, 3, 4, 6, 9, 12].map((count) => (
                    <option key={count} value={count}>
                      {count} monthly payments
                    </option>
                  ))}
                </select>
                {!isTerminal && balance > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleActivatePlan}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1220] rounded-lg hover:bg-[#1E293B] transition-colors disabled:opacity-60"
                  >
                    {busy ? 'Saving...' : 'Activate Payment Plan'}
                  </button>
                )}
              </div>

              {schedule.length > 0 && (
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Installment</th>
                        <th className="text-left font-medium px-4 py-2.5">Target due date</th>
                        <th className="text-right font-medium px-4 py-2.5">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {schedule.map((row) => (
                        <tr key={row.index}>
                          <td className="px-4 py-2.5 font-mono text-xs text-[#475569]">
                            {row.index} of {installments}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-[#0B1220] tabular-nums">
                            {row.dueDate}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-sm font-semibold text-[#0B1220] text-right tabular-nums">
                            {formatMoney(row.amountCents, invoice.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
