# Backlog

Deferred items. Move into a phase only after review.

## Out of scope for MVP
- KYC / AML checks
- OCR / data extraction from uploaded documents
- AI features
- Tax software integrations
- Time tracking (hourly invoices take manually entered hours for now)
- Marketing campaigns
- Mobile app
- White-labelling

## Deferred from MVP design
- Multi-tenancy (`firmId` on all tables) — currently single firm per deployment
- Real virus scanner (ClamAV / cloud AV) behind `VirusScanner` — the stub passes everything except the EICAR test file
- Real e-signature provider (DocuSign etc.) behind `EsignProvider` — currently stub
- Real Stripe integration behind `PaymentProvider` — currently stub
- Additional jurisdictions (data-only: add `prisma/seed/jurisdictions/<code>.ts`)
- Admin UI for editing deadline rules (Phase 3 ships read/seed-driven config)
- Multiple tax rates / tax per line item, multi-currency invoicing
- Credit notes / refunds UI (staff can record partial manual payments; online checkout pays the full balance)
- Notification preferences / digests (one email per event today)
- Rate limiting via shared store (Redis) — MVP uses DB-backed account lockout
- WebAuthn / passkeys; optional MFA for client users
- Data retention and deletion policies, GDPR export
- Client-facing document deletion / versioning

## Deferred from Phase 2 (client management)
- Typeahead client picker for relationships (currently a `<select>` capped at 500 active clients)
- Tag management page (rename / merge / delete tags, colours); tags are created inline today
- Note edit history (edits overwrite; the audit log records that an edit happened, not the text)
- Saved searches / CSV export of the client list
- Fuzzy (trigram similarity) ranking for search — GIN trigram indexes exist, search uses `ILIKE` today
- Route Auth.js `logger` through pino and drop expected `CredentialsSignin` noise
- pg 8.23 "client.query() while executing" deprecation comes from Prisma's adapter-pg inside
  interactive transactions; recheck on the next Prisma 7.x patch before pg 9

## Deferred from Phase 3 (workflow & deadlines)
- Manual card ordering within a board column (`boardOrder` exists; columns sort by next deadline)
- Bulk "roll forward" of last year's jobs into the new tax year
- Delete/cancel a job created by mistake (today: move back / close)
- Notes per job (Note.engagementId exists; UI shows client-level notes only)
- Admin UI for deadline rules and holidays (rules are seed data; recalculation on rule change)
- Reminder emails for upcoming/overdue deadlines; iCal feed of the compliance calendar
- Workload charts / capacity planning (dashboard shows counts only)
- Warn before leaving the board while a move is still saving (it's lost if you navigate away)

## Deferred from Phase 4 (client portal)
- Message attachments (`MessageAttachment` exists; documents go through requests / job uploads today)
- Signed copy of the document from the provider (`signedDocumentId` exists; the stub stores status + time only)
- Asynchronous scanning: uploads are scanned inline; a queue + `applyScanResult` callback for slow scanners
- Quarantine bucket for infected files (today they are deleted from storage at once)
- Direct-to-S3 presigned uploads for large files (uploads go through the server, capped at 10 MB)
- Client-side "I don't have this" on request items (staff mark items "Not needed")
- Request templates per form type, and reminders for overdue requests
- Confirmation before staff remove a document (soft delete; restoring needs DB access today)
- Resend a portal invitation from the UI once it has expired (72 hours)
- Staff-side unread badge in the navigation (the inbox shows unread per conversation)
- Optional MFA for portal users

## Deferred from Phase 5 (billing)
- Real Stripe Checkout behind `PaymentProvider` (and Stripe's webhook signature scheme); the stub's
  checkout page and HMAC webhook exercise the same event path
- Invoices not tied to a job (schema allows `engagementId = null`; the UI creates invoices from a job)
- Payment reminders for overdue invoices; statement of account per client
- Firm/billing settings editable in the UI (they come from env today) and a logo on the PDF
- Storing issued PDFs (rendered on demand today; a sent invoice's content can't change, only its status)
- Expiring abandoned PENDING checkouts (each Pay click starts a new one; voiding fails open ones)
- Revenue report by preparer/partner or by month, CSV export, cash-basis view (by payment date)
- Line item templates / price list per form type
