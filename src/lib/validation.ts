/**
 * Validation constants and helpers synchronized verbatim with firebase-blueprint.json
 * and firestore.rules so outgoing writes always satisfy schema constraints.
 */

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PLAN_TIERS = ['starter', 'pro', 'recovery'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export const CLIENT_STATUSES = ['active', 'archived'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const INVOICE_STATUSES = [
  'draft',
  'sent',
  'overdue',
  'payment_plan',
  'paid',
  'written_off',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const NOTICE_CHANNELS = ['email', 'letter', 'sms', 'portal'] as const;
export type NoticeChannel = (typeof NOTICE_CHANNELS)[number];

export const PAYMENT_METHODS = ['ach', 'wire', 'card', 'check', 'cash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const EXPENSE_CATEGORIES = [
  'software',
  'hosting',
  'marketing',
  'contractor',
  'office',
  'insurance',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CYCLES = ['monthly', 'annual'] as const;
export type BillingCycle = (typeof EXPENSE_CYCLES)[number];

export const EXPENSE_UTILIZATIONS = ['essential', 'review', 'redundant'] as const;
export type ExpenseUtilization = (typeof EXPENSE_UTILIZATIONS)[number];

export const EXPENSE_STATUSES = ['active', 'flagged', 'canceled'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const PATTERNS = {
  id: /^[a-zA-Z0-9_-]+$/,
  invoiceNumber: /^[A-Za-z0-9\-_/]+$/,
  isoDate: /^\d{4}-\d{2}-\d{2}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
} as const;

export const LIMITS = {
  id: 128,
  businessName: 120,
  contactEmail: 160,
  taxId: 40,
  paymentInstructions: 800,
  clientName: 120,
  company: 120,
  email: 160,
  phone: 40,
  notes: 600,
  invoiceNumber: 40,
  description: 400,
  noticeSubject: 200,
  noticeBody: 4000,
  paymentReference: 120,
  vendor: 120,
  expenseNotes: 400,
  minAmountCents: 100,
  maxAmountCents: 1_000_000_000,
  maxMonthlyExpenseCents: 100_000_000,
  maxTermsDays: 180,
  maxLateFeeRate: 36,
  maxInstallments: 24,
} as const;

export function sanitizeText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function isValidOptionalEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === '' || (trimmed.length <= LIMITS.email && PATTERNS.email.test(trimmed));
}

export function parseCurrencyToCents(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on CSV exports.
 */
export function escapeCsvCell(value: string | number): string {
  const str = String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
