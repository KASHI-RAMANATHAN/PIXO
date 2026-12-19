import type {
  BillingCycle,
  ClientStatus,
  Currency,
  ExpenseCategory,
  ExpenseStatus,
  ExpenseUtilization,
  InvoiceStatus,
  NoticeChannel,
  PaymentMethod,
  PlanTier,
} from './validation';

export interface BusinessProfile {
  ownerId: string;
  businessName: string;
  contactEmail: string;
  taxId: string;
  defaultCurrency: Currency;
  defaultLateFeeRate: number;
  defaultPaymentTermsDays: number;
  paymentInstructions: string;
  selectedPlan: PlanTier;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClientRecord {
  id: string;
  ownerId: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  notes: string;
  paymentTermsDays: number;
  status: ClientStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceRecord {
  id: string;
  ownerId: string;
  clientId: string;
  clientName: string;
  invoiceNumber: string;
  description: string;
  currency: Currency;
  amountCents: number;
  amountPaidCents: number;
  lateFeeRateAnnual: number;
  issueDate: string;
  dueDate: string;
  status: InvoiceStatus;
  escalationStage: number;
  lastNoticeSentAt: string;
  installmentsCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecoveryNoticeRecord {
  id: string;
  ownerId: string;
  invoiceId: string;
  stage: number;
  channel: NoticeChannel;
  subject: string;
  body: string;
  createdAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  ownerId: string;
  invoiceId: string;
  amountCents: number;
  method: PaymentMethod;
  paidDate: string;
  reference: string;
  createdAt?: unknown;
}

export interface ExpenseRecord {
  id: string;
  ownerId: string;
  vendor: string;
  category: ExpenseCategory;
  monthlyCostCents: number;
  billingCycle: BillingCycle;
  renewalDate: string;
  utilization: ExpenseUtilization;
  status: ExpenseStatus;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
