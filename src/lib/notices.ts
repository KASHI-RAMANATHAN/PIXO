import { formatMoney, getAccruedLateFeeCents, getInvoiceBalanceCents, getInvoiceDaysOverdue } from './finance';
import type { BusinessProfile, ClientRecord, InvoiceRecord } from './types';

export type NoticeToneMode = 'friends' | 'hustle';

export interface NoticeStageSpec {
  stage: 1 | 2 | 3 | 4;
  label: string;
  hustleLabel: string;
  timing: string;
  tone: string;
}

export const NOTICE_STAGES: NoticeStageSpec[] = [
  { stage: 1, label: '01. Chill Nudge', hustleLabel: '01. Friendly Check-In', timing: 'Due + 2 days', tone: 'Zero awkwardness, quick ping' },
  { stage: 2, label: '02. Playful Follow-Up', hustleLabel: '02. Firm Follow-Up', timing: 'Due + 7 days', tone: 'Clear ask for a pay-back day' },
  { stage: 3, label: '03. Honest Check-In', hustleLabel: '03. Late-Fee Notice', timing: 'Due + 21 days', tone: 'Offers easy mini-payments' },
  { stage: 4, label: '04. Final "Be Real" Text', hustleLabel: '04. Final Demand', timing: 'Due + 45 days', tone: 'Clear deadline to settle up' },
];

export function generateNoticeDraft(params: {
  stage: 1 | 2 | 3 | 4;
  invoice: InvoiceRecord;
  client?: ClientRecord;
  profile: BusinessProfile | null;
  mode?: NoticeToneMode;
}): { subject: string; body: string } {
  const { stage, invoice, client, profile, mode = 'friends' } = params;
  const sender = profile?.businessName || 'Me';
  const contactEmail = profile?.contactEmail || '';
  const instructions =
    profile?.paymentInstructions?.trim() ||
    'Venmo / Zelle / Cash App / bank transfer whenever you have a minute.';
  const recipient = client?.name?.split(' ')[0] || invoice.clientName;
  const balance = getInvoiceBalanceCents(invoice);
  const fee = getAccruedLateFeeCents(invoice);
  const overdueDays = getInvoiceDaysOverdue(invoice);
  const balanceStr = formatMoney(balance, invoice.currency);
  const feeStr = formatMoney(fee, invoice.currency);
  const totalWithFeeStr = formatMoney(balance + fee, invoice.currency);

  if (mode === 'friends') {
    switch (stage) {
      case 1:
        return {
          subject: `Quick split reminder: ${invoice.description} (${balanceStr})`,
          body: [
            `hey ${recipient}! quick heads up on the ${balanceStr} for ${invoice.description} (${invoice.invoiceNumber}).`,
            ``,
            `no rush at all—just wanted to drop it here before we both forget haha. you can send it via:`,
            instructions,
            ``,
            `appreciate you!`,
            `— ${sender}`,
          ].join('\n'),
        };
      case 2:
        return {
          subject: `Still even on ${invoice.description}? (${balanceStr})`,
          body: [
            `hey ${recipient}, circling back on the ${balanceStr} for ${invoice.description}—it's been about ${overdueDays > 0 ? `${overdueDays} days` : 'a bit'} since ${invoice.dueDate}.`,
            ``,
            `totally get that payday timing is weird sometimes. what day works best for you to send it over?`,
            ``,
            instructions,
            ``,
            `— ${sender}`,
          ].join('\n'),
        };
      case 3:
        return {
          subject: `Checking in on ${balanceStr} — ok to split it?`,
          body: [
            `hey ${recipient}, i really hate being that person texting about money, but I'm covering ${balanceStr} for ${invoice.description} right now and need to get my balance squared away.`,
            ``,
            `if paying it all at once is tight, we can split it into smaller weekly or monthly paybacks—just let me know what feels doable.`,
            ``,
            `Where to send:`,
            instructions,
            ``,
            `thanks for sorting this with me.`,
            `— ${sender}`,
          ].join('\n'),
        };
      case 4:
        return {
          subject: `Need to settle ${balanceStr} by this week`,
          body: [
            `hey ${recipient}, I need to close out the ${balanceStr} balance for ${invoice.description} (from ${invoice.dueDate}) within the next 5 days.`,
            ``,
            `I've waited patiently and want to keep things cool between us, so please send the full amount or message me a concrete payback date today.`,
            ``,
            instructions,
            ``,
            `— ${sender}`,
          ].join('\n'),
        };
    }
  }

  // Side-hustle / creator / freelance mode
  switch (stage) {
    case 1:
      return {
        subject: `Friendly reminder: ${invoice.invoiceNumber} (${balanceStr})`,
        body: [
          `Hi ${recipient},`,
          ``,
          `Hope your week is going great! Just dropping a quick reminder that ${invoice.invoiceNumber} for "${invoice.description}" (${balanceStr}) was due on ${invoice.dueDate}.`,
          ``,
          `Payment details:`,
          instructions,
          ``,
          `Let me know if you already sent it or need anything from my side!`,
          ``,
          `Best,`,
          sender,
          contactEmail,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    case 2:
      return {
        subject: `Past due: ${invoice.invoiceNumber} (${balanceStr})`,
        body: [
          `Hi ${recipient},`,
          ``,
          `Following up on ${invoice.invoiceNumber} (${balanceStr}) for "${invoice.description}", now ${overdueDays > 0 ? `${overdueDays} days past due` : 'past due'}.`,
          ``,
          `Could you confirm which day payment will go out? I'd love to wrap this up cleanly so we can keep future bookings moving smoothly.`,
          ``,
          instructions,
          ``,
          `Thanks,`,
          sender,
          contactEmail,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    case 3:
      return {
        subject: `Late-fee notice: ${invoice.invoiceNumber} (${fee > 0 ? totalWithFeeStr : balanceStr})`,
        body: [
          `Hi ${recipient},`,
          ``,
          `Invoice ${invoice.invoiceNumber} for "${invoice.description}" remains open past ${invoice.dueDate}.`,
          ``,
          `Balance due: ${balanceStr}`,
          fee > 0
            ? `Accrued late fee (${invoice.lateFeeRateAnnual}% APR): ${feeStr}\nUpdated total: ${totalWithFeeStr}`
            : `Late fee terms: ${invoice.lateFeeRateAnnual}% APR on overdue balances.`,
          ``,
          `Please remit within 7 days, or reply if you need a short installment plan to clear the balance.`,
          ``,
          instructions,
          ``,
          sender,
          contactEmail,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    case 4:
      return {
        subject: `Final notice before pause: ${invoice.invoiceNumber} (${fee > 0 ? totalWithFeeStr : balanceStr})`,
        body: [
          `Hi ${recipient},`,
          ``,
          `This is my final notice regarding unpaid invoice ${invoice.invoiceNumber} (${fee > 0 ? totalWithFeeStr : balanceStr}), originally due ${invoice.dueDate}.`,
          ``,
          `Please settle this balance or confirm a written payment plan within 7 calendar days. Otherwise, future work and file delivery will stay paused and this balance may move to formal recovery.`,
          ``,
          instructions,
          ``,
          sender,
          contactEmail,
        ]
          .filter(Boolean)
          .join('\n'),
      };
  }
}
