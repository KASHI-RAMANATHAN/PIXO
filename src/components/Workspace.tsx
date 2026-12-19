import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PieChart,
  Settings,
  Users,
  X,
} from 'lucide-react';
import {
  fetchBusinessProfile,
  fetchClients,
  fetchExpenses,
  fetchInvoices,
  loadSampleWorkspace,
} from '../lib/store';
import type { BusinessProfile, ClientRecord, ExpenseRecord, InvoiceRecord } from '../lib/types';
import { ClientsTab } from './ClientsTab';
import { ExpensesTab } from './ExpensesTab';
import { InvoiceDetailModal } from './InvoiceDetailModal';
import { InvoicesTab } from './InvoicesTab';
import { OverviewTab } from './OverviewTab';
import { SettingsTab } from './SettingsTab';

type WorkspaceTab = 'overview' | 'invoices' | 'clients' | 'expenses' | 'settings';

interface WorkspaceProps {
  user: User;
  onSignOut: () => void;
}

const NAV_ITEMS: { key: WorkspaceTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { key: 'invoices', label: 'Splits & IOUs', shortLabel: 'Splits', icon: FileText },
  { key: 'clients', label: 'People & Groups', shortLabel: 'People', icon: Users },
  { key: 'expenses', label: 'Subscriptions', shortLabel: 'Subs', icon: PieChart },
  { key: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
];

export function Workspace({ user, onSignOut }: WorkspaceProps) {
  const [tab, setTab] = useState<WorkspaceTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [hasSampleSeeded, setHasSampleSeeded] = useState(false);

  async function refreshAll() {
    setLoading(true);
    setLoadError(null);
    try {
      const [p, c, i, e] = await Promise.all([
        fetchBusinessProfile(user.uid),
        fetchClients(user.uid),
        fetchInvoices(user.uid),
        fetchExpenses(user.uid),
      ]);
      setProfile(p);
      setClients(c);
      setInvoices(i);
      setExpenses(e);
    } catch {
      setLoadError('Could not load your workspace data. Verify your account email is verified and retry.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [user.uid]);

  async function handleLoadSample() {
    if (hasSampleSeeded || seeding) return;
    setSeeding(true);
    try {
      await loadSampleWorkspace(user.uid);
      setHasSampleSeeded(true);
      await refreshAll();
    } catch {
      setLoadError('Unable to load sample workspace data.');
    } finally {
      setSeeding(false);
    }
  }

  const currency = profile?.defaultCurrency || 'USD';
  const selectedInvoice = selectedInvoiceId
    ? invoices.find((i) => i.id === selectedInvoiceId) || null
    : null;
  const selectedClient = selectedInvoice
    ? clients.find((c) => c.id === selectedInvoice.clientId)
    : undefined;

  const activeNavLabel = NAV_ITEMS.find((n) => n.key === tab)?.label || 'Overview';

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div>
        <div className="px-3 pt-2 pb-6">
          <span className="font-display text-lg font-bold tracking-tight text-[#0B1220]">ClearDue</span>
        </div>
        <nav className="space-y-1">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                tab === key
                  ? 'bg-[#0B1220] text-white'
                  : 'text-[#475569] hover:text-[#0B1220] hover:bg-[#F1F5F9]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="pt-4 border-t border-[#E2E8F0] px-2">
        <p className="text-xs font-medium text-[#0B1220] truncate">
          {profile?.businessName || user.displayName || 'Workspace Owner'}
        </p>
        <p className="text-xs text-[#64748B] truncate mb-3">{user.email}</p>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#475569] border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] hover:text-[#0B1220] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-white border-r border-[#E2E8F0] sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-white border-r border-[#E2E8F0] h-full">{sidebarContent}</div>
          <button
            type="button"
            className="flex-1 bg-[#0B1220]/35"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-[#E2E8F0] h-16 px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 -ml-2 text-[#475569] hover:text-[#0B1220]"
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <p className="text-sm text-[#64748B] truncate">
              Workspace <span className="mx-1.5 text-[#CBD5E1]">/</span>
              <span className="font-medium text-[#0B1220]">{activeNavLabel}</span>
            </p>
          </div>
          <p className="text-xs font-mono text-[#64748B] hidden sm:block whitespace-nowrap">
            {profile?.defaultCurrency || 'USD'} · {profile?.selectedPlan === 'pro' ? 'ClearDue+ ($4.99)' : profile?.selectedPlan === 'recovery' ? 'Side-Hustle ($12)' : 'Free Plan'}
          </p>
        </header>

        <main className="flex-1 p-5 lg:p-8 pb-24 lg:pb-8 max-w-[1280px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-24 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="h-64 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
                <div className="h-64 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
              </div>
            </div>
          ) : loadError ? (
            <div className="bg-white border border-[#FECACA] rounded-xl p-6 max-w-lg">
              <p className="text-sm text-[#B91C1C] mb-4">{loadError}</p>
              <button
                type="button"
                onClick={refreshAll}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1220] rounded-lg"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {tab === 'overview' && (
                <OverviewTab
                  currency={currency}
                  invoices={invoices}
                  expenses={expenses}
                  hasSampleSeeded={hasSampleSeeded}
                  seeding={seeding}
                  onLoadSample={handleLoadSample}
                  onOpenInvoice={(inv) => setSelectedInvoiceId(inv.id)}
                  onNavigate={(next) => setTab(next)}
                />
              )}

              {tab === 'invoices' && (
                <InvoicesTab
                  uid={user.uid}
                  profile={profile}
                  clients={clients}
                  invoices={invoices}
                  onCreated={(inv) => setInvoices((prev) => [inv, ...prev])}
                  onOpenInvoice={(inv) => setSelectedInvoiceId(inv.id)}
                  onGoToClients={() => setTab('clients')}
                />
              )}

              {tab === 'clients' && (
                <ClientsTab
                  uid={user.uid}
                  currency={currency}
                  clients={clients}
                  invoices={invoices}
                  onCreated={(cli) => setClients((prev) => [cli, ...prev])}
                  onUpdated={(id, patch) =>
                    setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
                  }
                  onDeleted={(id) => setClients((prev) => prev.filter((c) => c.id !== id))}
                />
              )}

              {tab === 'expenses' && (
                <ExpensesTab
                  uid={user.uid}
                  currency={currency}
                  expenses={expenses}
                  onCreated={(exp) => setExpenses((prev) => [exp, ...prev])}
                  onUpdated={(id, patch) =>
                    setExpenses((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)))
                  }
                  onDeleted={(id) => setExpenses((prev) => prev.filter((e) => e.id !== id))}
                />
              )}

              {tab === 'settings' && (
                <SettingsTab
                  uid={user.uid}
                  userEmail={user.email || ''}
                  profile={profile}
                  onSaved={(next) => setProfile(next)}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur border-t border-[#E4E8E3] grid grid-cols-5 h-16 no-print"
      >
        {NAV_ITEMS.map(({ key, shortLabel, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
              tab === key ? 'text-[#0B6B45]' : 'text-[#64748B]'
            }`}
          >
            <Icon className="w-5 h-5" />
            <span className="text-[11px] font-medium leading-none">{shortLabel}</span>
          </button>
        ))}
      </nav>

      {selectedInvoice && (
        <InvoiceDetailModal
          uid={user.uid}
          invoice={selectedInvoice}
          client={selectedClient}
          profile={profile}
          onClose={() => setSelectedInvoiceId(null)}
          onUpdated={(id, patch) =>
            setInvoices((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)))
          }
          onDeleted={(id) => setInvoices((prev) => prev.filter((i) => i.id !== id))}
        />
      )}
    </div>
  );
}
