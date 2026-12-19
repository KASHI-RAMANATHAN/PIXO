import { useState } from 'react';
import { Check } from 'lucide-react';
import { saveBusinessProfile } from '../lib/store';
import type { BusinessProfile } from '../lib/types';
import { CURRENCIES, LIMITS, isValidOptionalEmail, type Currency, type PlanTier } from '../lib/validation';

interface SettingsTabProps {
  uid: string;
  userEmail: string;
  profile: BusinessProfile | null;
  onSaved: (profile: BusinessProfile) => void;
}

export function SettingsTab({ uid, userEmail, profile, onSaved }: SettingsTabProps) {
  const [businessName, setBusinessName] = useState(profile?.businessName || '');
  const [contactEmail, setContactEmail] = useState(profile?.contactEmail || userEmail);
  const [taxId, setTaxId] = useState(profile?.taxId || '');
  const [defaultCurrency, setDefaultCurrency] = useState<Currency>(profile?.defaultCurrency || 'USD');
  const [defaultLateFeeRate, setDefaultLateFeeRate] = useState(String(profile?.defaultLateFeeRate ?? 18));
  const [defaultPaymentTermsDays, setDefaultPaymentTermsDays] = useState(
    String(profile?.defaultPaymentTermsDays ?? 30)
  );
  const [paymentInstructions, setPaymentInstructions] = useState(profile?.paymentInstructions || '');
  const [selectedPlan, setSelectedPlan] = useState<PlanTier>(profile?.selectedPlan || 'starter');
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedFlag(false);
    if (!businessName.trim()) {
      setError('Business name is required.');
      return;
    }
    if (!isValidOptionalEmail(contactEmail)) {
      setError('Enter a valid contact email.');
      return;
    }
    setSaving(true);
    try {
      const updated = await saveBusinessProfile(uid, profile, {
        businessName,
        contactEmail,
        taxId,
        defaultCurrency,
        defaultLateFeeRate: Number(defaultLateFeeRate) || 0,
        defaultPaymentTermsDays: Number(defaultPaymentTermsDays) || 30,
        paymentInstructions,
        selectedPlan,
      });
      onSaved(updated);
      setSavedFlag(true);
    } catch {
      setError('Could not save settings. Please retry.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-8">
      <form onSubmit={handleSave} className="bg-white border border-[#E2E8F0] rounded-xl p-6 lg:p-8 space-y-6">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B1220]">Business profile & billing defaults</h2>
          <p className="text-xs text-[#64748B] mt-1">
            Stored strictly in your private account path. Used automatically on printable statements and recovery notices.
          </p>
        </div>

        {error && (
          <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5" role="alert">
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-name" className="block text-xs font-medium text-[#475569] mb-1">
              Business name
            </label>
            <input
              id="set-name"
              type="text"
              maxLength={LIMITS.businessName}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Northwind Advisory LLC"
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
              required
            />
          </div>
          <div>
            <label htmlFor="set-email" className="block text-xs font-medium text-[#475569] mb-1">
              Remittance / reply-to email
            </label>
            <input
              id="set-email"
              type="email"
              maxLength={LIMITS.contactEmail}
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="set-tax" className="block text-xs font-medium text-[#475569] mb-1">
              Tax ID / EIN (optional)
            </label>
            <input
              id="set-tax"
              type="text"
              maxLength={LIMITS.taxId}
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="set-curr" className="block text-xs font-medium text-[#475569] mb-1">
              Default currency
            </label>
            <select
              id="set-curr"
              value={defaultCurrency}
              onChange={(e) => setDefaultCurrency(e.target.value as Currency)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="set-terms" className="block text-xs font-medium text-[#475569] mb-1">
              Default net terms (days)
            </label>
            <input
              id="set-terms"
              type="number"
              min={0}
              max={180}
              value={defaultPaymentTermsDays}
              onChange={(e) => setDefaultPaymentTermsDays(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-apr" className="block text-xs font-medium text-[#475569] mb-1">
              Default late-fee rate (% APR)
            </label>
            <input
              id="set-apr"
              type="number"
              min={0}
              max={36}
              step="0.5"
              value={defaultLateFeeRate}
              onChange={(e) => setDefaultLateFeeRate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="set-plan" className="block text-xs font-medium text-[#475569] mb-1">
              ClearDue plan preference
            </label>
            <select
              id="set-plan"
              value={selectedPlan}
              onChange={(e) => setSelectedPlan(e.target.value as PlanTier)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
            >
              <option value="starter">Free ($0/mo · up to 3 active splits)</option>
              <option value="pro">ClearDue+ ($4.99/mo · unlimited personal)</option>
              <option value="recovery">Side-Hustle ($12/mo · clients & late fees)</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="set-inst" className="block text-xs font-medium text-[#475569] mb-1">
            Where friends & clients pay you (Venmo, Zelle, Cash App, bank transfer)
          </label>
          <textarea
            id="set-inst"
            rows={4}
            maxLength={LIMITS.paymentInstructions}
            value={paymentInstructions}
            onChange={(e) => setPaymentInstructions(e.target.value)}
            placeholder="Venmo: @yourhandle · Zelle: you@email.com · Cash App: $yourtag"
            className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg"
          />
        </div>

        <div className="pt-4 border-t border-[#E2E8F0] flex items-center gap-4">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B6B45] rounded-lg hover:bg-[#085234] transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
          {savedFlag && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0B6B45]">
              <Check className="w-4 h-4" />
              Saved securely
            </span>
          )}
        </div>
      </form>

      <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 text-sm">
        <h3 className="font-display text-base font-bold text-[#090D12] mb-2">Viral growth & monetization playbook</h3>
        <ol className="list-decimal list-inside space-y-2 text-[#475569] leading-relaxed">
          <li>Keep Free unlocked for 3 splits + the Leak Check calculator so TikTok/Reels viewers try it instantly with zero friction.</li>
          <li>Post short screen-recorded hooks showing the Leak Check turning forgotten free trials into “3 round-trip flights you just lost.”</li>
          <li>Turn on $4.99/mo ClearDue+ and $12/mo Side-Hustle checkout once you connect Stripe or Lemon Squeezy via server-side environment secrets.</li>
        </ol>
      </div>
    </div>
  );
}
