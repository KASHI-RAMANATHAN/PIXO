# ClearDue Security Specification

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document (`profile`, `client`, `invoice`, `notice`, `payment`, `expense`) carries an immutable `ownerId` matching `request.auth.uid` with `request.auth.token.email_verified == true`. No user can read, list, create, update, or delete another user's financial data or client PII.
2. **Referential Integrity**: An `invoice` cannot be created unless its `clientId` exists in `/clients/{clientId}` and is owned by `request.auth.uid`. A `notice` or `payment` cannot be created unless its parent `/invoices/{invoiceId}` exists and is owned by `request.auth.uid`.
3. **Terminal State Locking**: Once an `invoice.status` reaches `'paid'` or `'written_off'`, client SDK updates are permanently denied. Once a `payment` or `notice` is recorded, updates and deletes are denied (immutable audit trail).
4. **Atomic Balance Sync**: Recording a payment in `/invoices/{invoiceId}/payments/{paymentId}` must atomically update the parent `/invoices/{invoiceId}` in the same batch (`getAfter()` confirms `amountPaidCents` increased and never exceeds `amountCents`).
5. **Server Timestamps & Boundary Caps**: Every `createdAt` and `updatedAt` equals `request.time`. Every string field has strict `.size()` bounds and ID/date/invoiceNumber fields validate against regex allowlists.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Identity Spoofing on Client Create**: `{ "ownerId": "victim_uid", "name": "Acme", ... }` sent by `attacker_uid`.
2. **Unverified Email Token Write**: Signed-in token with `email_verified: false` attempting to create `/clients/c1`.
3. **Orphaned Invoice Creation**: `/invoices/inv1` referencing non-existent `clientId: "ghost_client"` or another user's `clientId`.
4. **Shadow Field Injection on Profile Create**: Adding `"isAdmin": true` or `"creditBalance": 999999` to `/users/{uid}/private/profile`.
5. **Shadow Update on Invoice**: Updating `/invoices/inv1` with `"ownerId": "other_uid"` alongside `"status": "sent"`.
6. **Value Poisoning on Payment**: Creating payment with `"amountCents": -5000` or `"amountCents": "1000"` (string instead of int).
7. **Overpayment / Desynced Batch Write**: Adding `/invoices/inv1/payments/p1` for `50000` cents without atomically increasing parent invoice `amountPaidCents`.
8. **Terminal State Mutation**: Attempting to update an invoice whose existing `status` is `'paid'` back to `'sent'` or modifying its `amountCents`.
9. **Path Variable Poisoning**: Requesting `/invoices/<150-char-junk-id>` or `/clients/bad!id$chars`.
10. **Forged Client Timestamp**: Creating `/expenses/e1` with `createdAt` set to `"2020-01-01T00:00:00Z"` instead of `request.time`.
11. **PII Cross-Tenant Read / Blanket List**: Running `list` on `/clients` or `get` on `/users/victim_uid/private/profile` as `attacker_uid`.
12. **Tampering with Immutable Audit Log**: Attempting `update` or `delete` on `/invoices/inv1/payments/p1` or `/invoices/inv1/notices/n1`.
