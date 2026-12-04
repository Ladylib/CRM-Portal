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
- Real virus scanner (ClamAV) behind the `Scanner` interface — currently no-op
- Real e-signature provider (DocuSign etc.) behind `EsignProvider` — currently stub
- Real Stripe integration behind `PaymentProvider` — currently stub
- Additional jurisdictions (data-only: add `prisma/seed/jurisdictions/<code>.ts`)
- Admin UI for editing deadline rules (Phase 3 ships read/seed-driven config)
- Multiple tax rates / tax per line item, multi-currency invoicing
- Partial payments / credit notes / refunds UI
- Email notifications for new messages, requests and invoices (Mailpit used only for auth emails initially)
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
