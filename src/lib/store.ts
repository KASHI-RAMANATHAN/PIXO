import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  BusinessProfile,
  ClientRecord,
  ExpenseRecord,
  InvoiceRecord,
  PaymentRecord,
  RecoveryNoticeRecord,
} from './types';
import {
  LIMITS,
  sanitizeText,
  type BillingCycle,
  type ClientStatus,
  type Currency,
  type ExpenseCategory,
  type ExpenseStatus,
  type ExpenseUtilization,
  type InvoiceStatus,
  type NoticeChannel,
  type PaymentMethod,
  type PlanTier,
} from './validation';

function makeSafeId(prefix: string): string {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`.slice(0, LIMITS.id);
}

// -----------------------------------------------------------------------------
// Business Profile
// -----------------------------------------------------------------------------
export async function fetchBusinessProfile(uid: string): Promise<BusinessProfile | null> {
  const path = `users/${uid}/private/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    return snap.exists() ? (snap.data() as BusinessProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveBusinessProfile(
  uid: string,
  existing: BusinessProfile | null,
  input: {
    businessName: string;
    contactEmail: string;
    taxId: string;
    defaultCurrency: Currency;
    defaultLateFeeRate: number;
    defaultPaymentTermsDays: number;
    paymentInstructions: string;
    selectedPlan: PlanTier;
  }
): Promise<BusinessProfile> {
  const path = `users/${uid}/private/profile`;
  const ref = doc(db, 'users', uid, 'private', 'profile');
  const clean = {
    businessName: sanitizeText(input.businessName, LIMITS.businessName) || 'My Business',
    contactEmail: sanitizeText(input.contactEmail, LIMITS.contactEmail),
    taxId: sanitizeText(input.taxId, LIMITS.taxId),
    defaultCurrency: input.defaultCurrency,
    defaultLateFeeRate: Math.max(0, Math.min(LIMITS.maxLateFeeRate, Number(input.defaultLateFeeRate) || 0)),
    defaultPaymentTermsDays: Math.max(
      0,
      Math.min(LIMITS.maxTermsDays, Math.round(Number(input.defaultPaymentTermsDays) || 0))
    ),
    paymentInstructions: sanitizeText(input.paymentInstructions, LIMITS.paymentInstructions),
    selectedPlan: input.selectedPlan,
  };

  try {
    if (!existing) {
      await setDoc(ref, {
        ownerId: uid,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      ownerId: uid,
      ...clean,
    };
  } catch (error) {
    handleFirestoreError(error, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

// -----------------------------------------------------------------------------
// Clients
// -----------------------------------------------------------------------------
export async function fetchClients(uid: string): Promise<ClientRecord[]> {
  const path = 'clients';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createClient(
  uid: string,
  input: {
    name: string;
    company: string;
    email: string;
    phone: string;
    notes: string;
    paymentTermsDays: number;
  }
): Promise<ClientRecord> {
  const id = makeSafeId('cli');
  const path = `clients/${id}`;
  const data = {
    ownerId: uid,
    name: sanitizeText(input.name, LIMITS.clientName),
    company: sanitizeText(input.company, LIMITS.company),
    email: sanitizeText(input.email, LIMITS.email),
    phone: sanitizeText(input.phone, LIMITS.phone),
    notes: sanitizeText(input.notes, LIMITS.notes),
    paymentTermsDays: Math.max(0, Math.min(LIMITS.maxTermsDays, Math.round(input.paymentTermsDays || 0))),
    status: 'active' as ClientStatus,
  };
  try {
    await setDoc(doc(db, 'clients', id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClient(
  clientId: string,
  input: {
    name: string;
    company: string;
    email: string;
    phone: string;
    notes: string;
    paymentTermsDays: number;
    status: ClientStatus;
  }
): Promise<void> {
  const path = `clients/${clientId}`;
  try {
    await updateDoc(doc(db, 'clients', clientId), {
      name: sanitizeText(input.name, LIMITS.clientName),
      company: sanitizeText(input.company, LIMITS.company),
      email: sanitizeText(input.email, LIMITS.email),
      phone: sanitizeText(input.phone, LIMITS.phone),
      notes: sanitizeText(input.notes, LIMITS.notes),
      paymentTermsDays: Math.max(0, Math.min(LIMITS.maxTermsDays, Math.round(input.paymentTermsDays || 0))),
      status: input.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClient(clientId: string): Promise<void> {
  const path = `clients/${clientId}`;
  try {
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Invoices
// -----------------------------------------------------------------------------
export async function fetchInvoices(uid: string): Promise<InvoiceRecord[]> {
  const path = 'invoices';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createInvoice(
  uid: string,
  input: {
    clientId: string;
    clientName: string;
    invoiceNumber: string;
    description: string;
    currency: Currency;
    amountCents: number;
    lateFeeRateAnnual: number;
    issueDate: string;
    dueDate: string;
    status: 'draft' | 'sent' | 'overdue';
  }
): Promise<InvoiceRecord> {
  const id = makeSafeId('inv');
  const path = `invoices/${id}`;
  const data = {
    ownerId: uid,
    clientId: input.clientId,
    clientName: sanitizeText(input.clientName, LIMITS.clientName),
    invoiceNumber: sanitizeText(input.invoiceNumber, LIMITS.invoiceNumber),
    description: sanitizeText(input.description, LIMITS.description),
    currency: input.currency,
    amountCents: Math.max(LIMITS.minAmountCents, Math.min(LIMITS.maxAmountCents, Math.round(input.amountCents))),
    amountPaidCents: 0,
    lateFeeRateAnnual: Math.max(0, Math.min(LIMITS.maxLateFeeRate, Number(input.lateFeeRateAnnual) || 0)),
    issueDate: input.issueDate,
    dueDate: input.dueDate,
    status: input.status as InvoiceStatus,
    escalationStage: 0,
    lastNoticeSentAt: '',
    installmentsCount: 0,
  };
  try {
    await setDoc(doc(db, 'invoices', id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInvoiceStatus(
  invoiceId: string,
  status: 'sent' | 'overdue' | 'written_off'
): Promise<void> {
  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function configurePaymentPlan(
  invoiceId: string,
  installmentsCount: number
): Promise<void> {
  const path = `invoices/${invoiceId}`;
  const count = Math.max(2, Math.min(LIMITS.maxInstallments, Math.round(installmentsCount)));
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      status: 'payment_plan',
      installmentsCount: count,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDraftInvoice(invoiceId: string): Promise<void> {
  const path = `invoices/${invoiceId}`;
  try {
    await deleteDoc(doc(db, 'invoices', invoiceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Recovery Notices (atomic update of parent invoice escalation stage)
// -----------------------------------------------------------------------------
export async function fetchInvoiceNotices(uid: string, invoiceId: string): Promise<RecoveryNoticeRecord[]> {
  const path = `invoices/${invoiceId}/notices`;
  try {
    const q = query(collection(db, 'invoices', invoiceId, 'notices'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryNoticeRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logRecoveryNotice(
  uid: string,
  invoice: InvoiceRecord,
  input: {
    stage: 1 | 2 | 3 | 4;
    channel: NoticeChannel;
    subject: string;
    body: string;
    sentDateIso: string;
  }
): Promise<RecoveryNoticeRecord> {
  const noticeId = makeSafeId('ntc');
  const path = `invoices/${invoice.id}/notices/${noticeId}`;
  const noticeData = {
    ownerId: uid,
    invoiceId: invoice.id,
    stage: input.stage,
    channel: input.channel,
    subject: sanitizeText(input.subject, LIMITS.noticeSubject),
    body: sanitizeText(input.body, LIMITS.noticeBody),
  };
  const nextStatus: InvoiceStatus =
    invoice.status === 'payment_plan'
      ? 'payment_plan'
      : input.stage >= 2
        ? 'overdue'
        : 'sent';
  const nextStage = Math.max(invoice.escalationStage, input.stage);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invoice.id, 'notices', noticeId), {
      ...noticeData,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'invoices', invoice.id), {
      escalationStage: nextStage,
      lastNoticeSentAt: input.sentDateIso,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { id: noticeId, ...noticeData };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Payments (atomic write matching Firestore getAfter() rule)
// -----------------------------------------------------------------------------
export async function fetchInvoicePayments(uid: string, invoiceId: string): Promise<PaymentRecord[]> {
  const path = `invoices/${invoiceId}/payments`;
  try {
    const q = query(collection(db, 'invoices', invoiceId, 'payments'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordInvoicePayment(
  uid: string,
  invoice: InvoiceRecord,
  input: {
    amountCents: number;
    method: PaymentMethod;
    paidDate: string;
    reference: string;
  }
): Promise<{ payment: PaymentRecord; newAmountPaidCents: number; newStatus: InvoiceStatus }> {
  const remaining = Math.max(0, invoice.amountCents - invoice.amountPaidCents);
  const amountCents = Math.max(1, Math.min(remaining, Math.round(input.amountCents)));
  const newAmountPaidCents = invoice.amountPaidCents + amountCents;
  const newStatus: InvoiceStatus =
    newAmountPaidCents >= invoice.amountCents
      ? 'paid'
      : invoice.status === 'draft'
        ? 'sent'
        : invoice.status;

  const paymentId = makeSafeId('pay');
  const path = `invoices/${invoice.id}/payments/${paymentId}`;
  const paymentData = {
    ownerId: uid,
    invoiceId: invoice.id,
    amountCents,
    method: input.method,
    paidDate: input.paidDate,
    reference: sanitizeText(input.reference, LIMITS.paymentReference),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invoice.id, 'payments', paymentId), {
      ...paymentData,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'invoices', invoice.id), {
      amountPaidCents: newAmountPaidCents,
      status: newStatus,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      payment: { id: paymentId, ...paymentData },
      newAmountPaidCents,
      newStatus,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Recurring Expenses (Cost-Leak Audit)
// -----------------------------------------------------------------------------
export async function fetchExpenses(uid: string): Promise<ExpenseRecord[]> {
  const path = 'expenses';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExpenseRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createExpense(
  uid: string,
  input: {
    vendor: string;
    category: ExpenseCategory;
    monthlyCostCents: number;
    billingCycle: BillingCycle;
    renewalDate: string;
    utilization: ExpenseUtilization;
    notes: string;
  }
): Promise<ExpenseRecord> {
  const id = makeSafeId('exp');
  const path = `expenses/${id}`;
  const status: ExpenseStatus = input.utilization === 'redundant' ? 'flagged' : 'active';
  const data = {
    ownerId: uid,
    vendor: sanitizeText(input.vendor, LIMITS.vendor),
    category: input.category,
    monthlyCostCents: Math.max(0, Math.min(LIMITS.maxMonthlyExpenseCents, Math.round(input.monthlyCostCents))),
    billingCycle: input.billingCycle,
    renewalDate: input.renewalDate,
    utilization: input.utilization,
    status,
    notes: sanitizeText(input.notes, LIMITS.expenseNotes),
  };
  try {
    await setDoc(doc(db, 'expenses', id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateExpense(
  expenseId: string,
  input: {
    vendor: string;
    category: ExpenseCategory;
    monthlyCostCents: number;
    billingCycle: BillingCycle;
    renewalDate: string;
    utilization: ExpenseUtilization;
    status: ExpenseStatus;
    notes: string;
  }
): Promise<void> {
  const path = `expenses/${expenseId}`;
  try {
    await updateDoc(doc(db, 'expenses', expenseId), {
      vendor: sanitizeText(input.vendor, LIMITS.vendor),
      category: input.category,
      monthlyCostCents: Math.max(0, Math.min(LIMITS.maxMonthlyExpenseCents, Math.round(input.monthlyCostCents))),
      billingCycle: input.billingCycle,
      renewalDate: input.renewalDate,
      utilization: input.utilization,
      status: input.status,
      notes: sanitizeText(input.notes, LIMITS.expenseNotes),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteExpense(expenseId: string): Promise<void> {
  const path = `expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// One-time sample workspace loader (explicit button click only, <= 10 docs)
// -----------------------------------------------------------------------------
export async function loadSampleWorkspace(uid: string): Promise<void> {
  const clientAId = makeSafeId('cli');
  const clientBId = makeSafeId('cli');
  const clientCId = makeSafeId('cli');
  const today = new Date().toISOString().slice(0, 10);
  const shift = (days: number) => {
    const dt = new Date();
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'clients', clientAId), {
      ownerId: uid,
      name: 'Maya Patel',
      company: 'Roommate · Apt 4B',
      email: 'maya.patel@example.com',
      phone: '+1 (312) 555-0148',
      notes: 'Usually sends Zelle on Fridays after payday.',
      paymentTermsDays: 7,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'clients', clientBId), {
      ownerId: uid,
      name: 'Jordan Brooks',
      company: 'Weekend Trip Group',
      email: 'jordan.b@example.com',
      phone: '+1 (415) 555-0192',
      notes: 'Still owes share of Airbnb + concert tickets.',
      paymentTermsDays: 7,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'clients', clientCId), {
      ownerId: uid,
      name: 'Chloe Kim',
      company: 'Side-Hustle Photo Client',
      email: 'chloe.kim@example.com',
      phone: '+1 (646) 555-0174',
      notes: 'Senior grad shoot deposit + edited gallery.',
      paymentTermsDays: 14,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Save 3 relatable splits / side-hustle IOUs
    const inv1Id = makeSafeId('inv');
    const inv2Id = makeSafeId('inv');
    const inv3Id = makeSafeId('inv');

    batch.set(doc(db, 'invoices', inv1Id), {
      ownerId: uid,
      clientId: clientBId,
      clientName: 'Weekend Trip Group',
      invoiceNumber: 'TRIP-204',
      description: 'Airbnb split + concert wristbands (3 nights)',
      currency: 'USD',
      amountCents: 38500,
      amountPaidCents: 0,
      lateFeeRateAnnual: 0,
      issueDate: shift(-34),
      dueDate: shift(-27),
      status: 'overdue',
      escalationStage: 2,
      lastNoticeSentAt: shift(-6),
      installmentsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'invoices', inv2Id), {
      ownerId: uid,
      clientId: clientAId,
      clientName: 'Roommate · Apt 4B',
      invoiceNumber: 'RENT-05',
      description: 'Half of electric bill + fiber Wi-Fi',
      currency: 'USD',
      amountCents: 11800,
      amountPaidCents: 0,
      lateFeeRateAnnual: 0,
      issueDate: shift(-18),
      dueDate: shift(-11),
      status: 'overdue',
      escalationStage: 1,
      lastNoticeSentAt: shift(-3),
      installmentsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'invoices', inv3Id), {
      ownerId: uid,
      clientId: clientCId,
      clientName: 'Side-Hustle Photo Client',
      invoiceNumber: 'GIG-108',
      description: 'Grad shoot editing & final gallery delivery',
      currency: 'USD',
      amountCents: 24000,
      amountPaidCents: 0,
      lateFeeRateAnnual: 12,
      issueDate: today,
      dueDate: shift(7),
      status: 'sent',
      escalationStage: 0,
      lastNoticeSentAt: '',
      installmentsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Save 3 relatable subscriptions / sneaky trials
    const exp1Id = makeSafeId('exp');
    const exp2Id = makeSafeId('exp');
    const exp3Id = makeSafeId('exp');

    batch.set(doc(db, 'expenses', exp1Id), {
      ownerId: uid,
      vendor: 'Video Editor Pro Trial',
      category: 'software',
      monthlyCostCents: 2499,
      billingCycle: 'monthly',
      renewalDate: shift(4),
      utilization: 'redundant',
      status: 'flagged',
      notes: 'Forgot to cancel free trial — renews this week.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'expenses', exp2Id), {
      ownerId: uid,
      vendor: 'Music & Cloud Bundle',
      category: 'software',
      monthlyCostCents: 1699,
      billingCycle: 'monthly',
      renewalDate: shift(19),
      utilization: 'essential',
      status: 'active',
      notes: 'Used daily on commute.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'expenses', exp3Id), {
      ownerId: uid,
      vendor: 'Boutique Gym Pass',
      category: 'other',
      monthlyCostCents: 7900,
      billingCycle: 'monthly',
      renewalDate: shift(9),
      utilization: 'review',
      status: 'active',
      notes: 'Only went twice last month — downgrade tier?',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch_sample_seed');
  }
}
