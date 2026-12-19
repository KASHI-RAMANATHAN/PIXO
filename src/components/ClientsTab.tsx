import { useState } from 'react';
import { Download, Plus, Trash2, X } from 'lucide-react';
import { formatMoney, getInvoiceBalanceCents, getInvoiceDaysOverdue, todayIsoDate } from '../lib/finance';
import { createClient, deleteClient, updateClient } from '../lib/store';
import type { ClientRecord, InvoiceRecord } from '../lib/types';
import { LIMITS, downloadCsv, isValidOptionalEmail, type Currency } from '../lib/validation';

interface ClientsTabProps {
  uid: string;
  currency: Currency;
  clients: ClientRecord[];
  invoices: InvoiceRecord[];
  onCreated: (client: ClientRecord) => void;
  onUpdated: (clientId: string, patch: Partial<ClientRecord>) => void;
  onDeleted: (clientId: string) => void;
}

export function ClientsTab({
  uid,
  currency,
  clients,
  invoices,
  onCreated,
  onUpdated,
  onDeleted,
}: ClientsTabProps) {
  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [terms, setTerms] = useState('30');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Contact name is required.');
      return;
    }
    if (!isValidOptionalEmail(email)) {
      setError('Enter a valid email address or leave it blank.');
      return;
    }
    setBusy(true);
    try {
      const created = await createClient(uid, {
        name,
        company,
        email,
        phone,
        notes,
        paymentTermsDays: Number(terms) || 30,
      });
      onCreated(created);
      setShowModal(false);
      setName('');
      setCompany('');
      setEmail('');
      setPhone('');
      setNotes('');
    } catch {
      setError('Unable to save client. Please retry.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleArchive(client: ClientRecord) {
    const nextStatus = client.status === 'active' ? 'archived' : 'active';
    try {
      await updateClient(client.id, {
        name: client.name,
        company: client.company,
        email: client.email,
        phone: client.phone,
        notes: client.notes,
        paymentTermsDays: client.paymentTermsDays,
        status: nextStatus,
      });
      onUpdated(client.id, { status: nextStatus });
    } catch {
      setError('Unable to update client status.');
    }
  }

  async function handleRemove(client: ClientRecord) {
    const hasInvoices = invoices.some((inv) => inv.clientId === client.id);
    if (hasInvoices) {
      setError('Archive clients with invoice history instead of deleting them.');
      return;
    }
    try {
      await deleteClient(client.id);
      onDeleted(client.id);
    } catch {
      setError('Unable to delete client.');
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `cleardue-clients-${todayIsoDate()}.csv`,
      ['Company', 'Contact', 'Email', 'Phone', 'Terms (Days)', 'Status'],
      clients.map((c) => [c.company, c.name, c.email, c.phone, c.paymentTermsDays, c.status])
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-[#475569]">
          <span className="font-mono font-semibold text-[#090D12] tabular-nums">{clients.length}</span> people, roommates & side-hustle clients saved privately
        </p>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={clients.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#090D12] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#FAFBF9] transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Person
          </button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5" role="alert">
          {error}
        </p>
      )}

      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        {clients.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#0B1220] mb-1">No clients added yet</p>
            <p className="text-xs text-[#64748B]">Add your first customer to start issuing tracked invoices and payment notices.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                <tr>
                  <th className="text-left font-medium px-6 py-3">Account</th>
                  <th className="text-left font-medium px-4 py-3">Contact</th>
                  <th className="text-left font-medium px-4 py-3">Terms</th>
                  <th className="text-right font-medium px-4 py-3">Open balance</th>
                  <th className="text-right font-medium px-4 py-3">Overdue</th>
                  <th className="text-right font-medium px-6 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {clients.map((client) => {
                  const clientInvs = invoices.filter(
                    (i) => i.clientId === client.id && i.status !== 'paid' && i.status !== 'written_off'
                  );
                  const openCents = clientInvs.reduce((sum, i) => sum + getInvoiceBalanceCents(i), 0);
                  const overdueCents = clientInvs
                    .filter((i) => getInvoiceDaysOverdue(i) > 0 || i.status === 'overdue')
                    .reduce((sum, i) => sum + getInvoiceBalanceCents(i), 0);
                  const hasHistory = invoices.some((i) => i.clientId === client.id);

                  return (
                    <tr key={client.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-6 py-3.5">
                        <p className="font-medium text-[#0B1220]">{client.company || client.name}</p>
                        <p className="text-xs text-[#64748B]">
                          {client.status === 'archived' ? 'Archived' : 'Active'}
                          {client.notes ? ` · ${client.notes.slice(0, 48)}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#475569]">
                        <p className="font-medium text-[#0B1220]">{client.name}</p>
                        <p>{client.email || '—'}</p>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                        Net {client.paymentTermsDays}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-medium text-[#0B1220] tabular-nums whitespace-nowrap">
                        {formatMoney(openCents, currency)}
                      </td>
                      <td className={`px-4 py-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${overdueCents > 0 ? 'text-[#B91C1C]' : 'text-[#64748B]'}`}>
                        {overdueCents > 0 ? formatMoney(overdueCents, currency) : '—'}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => toggleArchive(client)}
                            className="text-xs font-medium text-[#475569] hover:text-[#0B1220]"
                          >
                            {client.status === 'active' ? 'Archive' : 'Restore'}
                          </button>
                          {!hasHistory && (
                            <button
                              type="button"
                              onClick={() => handleRemove(client)}
                              aria-label="Delete client"
                              className="text-[#64748B] hover:text-[#B91C1C]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#0B1220]">Add client</h2>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 text-[#64748B] hover:text-[#0B1220]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdd} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cli-name" className="block text-xs font-medium text-[#475569] mb-1">
                    Primary contact name
                  </label>
                  <input
                    id="cli-name"
                    type="text"
                    maxLength={LIMITS.clientName}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="cli-company" className="block text-xs font-medium text-[#475569] mb-1">
                    Company
                  </label>
                  <input
                    id="cli-company"
                    type="text"
                    maxLength={LIMITS.company}
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cli-email" className="block text-xs font-medium text-[#475569] mb-1">
                    Billing email
                  </label>
                  <input
                    id="cli-email"
                    type="email"
                    maxLength={LIMITS.email}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="cli-phone" className="block text-xs font-medium text-[#475569] mb-1">
                    Phone
                  </label>
                  <input
                    id="cli-phone"
                    type="tel"
                    maxLength={LIMITS.phone}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cli-terms" className="block text-xs font-medium text-[#475569] mb-1">
                  Payment terms (days)
                </label>
                <input
                  id="cli-terms"
                  type="number"
                  min={0}
                  max={180}
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cli-notes" className="block text-xs font-medium text-[#475569] mb-1">
                  Billing notes
                </label>
                <textarea
                  id="cli-notes"
                  rows={2}
                  maxLength={LIMITS.notes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="PO requirements, preferred transfer method..."
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                />
              </div>
              <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-[#475569]">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0A3C24] disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Save Client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
