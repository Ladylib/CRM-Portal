# CLAUDE.md — Tax Practice CRM + Client Portal

CRM for accounting/tax firms (staff: Partner, Preparer, Admin) plus a client portal (Client role).
Single firm per deployment. MVP built in phases; see "Phases" below and BACKLOG.md for deferred work.

## Stack
- Next.js (App Router) + TypeScript (strict), Tailwind CSS, shadcn/ui
- PostgreSQL + Prisma
- Auth.js v5 (Credentials provider, JWT sessions) + TOTP MFA (mandatory for staff)
- S3-compatible storage (MinIO in dev, server-side encryption enabled)
- Zod for all input validation; pino logger with redaction
- Vitest (unit + integration against a real test Postgres), Playwright (e2e)
- Package manager: pnpm

@AGENTS.md

## Commands
```
docker compose up -d                # postgres, postgres-test (:5433, in-memory), minio, mailpit (app: --profile app)
pnpm install                        # runs prisma generate
cp .env.example .env                # then generate real secrets for AUTH_SECRET / *_KEY
pnpm db:setup                       # migrate deploy + storage:init (bucket, SSE) + seed
pnpm dev                            # http://localhost:3000 (staff), /portal (clients)
pnpm lint && pnpm typecheck         # typecheck runs `next typegen` first (LayoutProps/PageProps)
pnpm test:unit                      # no services needed
pnpm test:integration               # migrates (non-destructive) + uses postgres-test on :5433
pnpm test:e2e                       # migrates + seeds postgres-test, dev server on :3100 (.next-e2e)
pnpm check                          # lint + typecheck + all vitest
```
Mailpit UI: http://localhost:8025 · MinIO S3 API: http://localhost:9000

- Clean test DB: `docker compose restart postgres-test` (tmpfs). Don't use `migrate reset` from
  automation: Prisma blocks it for AI agents, and tests are written not to need an empty DB.
- `pnpm setup` is a pnpm built-in (edits PATH); the project script is `pnpm db:setup`.

Demo logins (password = `SEED_PASSWORD` in .env): partner@demo.test and reviewer@demo.test (MFA
pre-enrolled with `E2E_TOTP_SECRET`; two people so sign-off can be demoed), preparer@demo.test /
admin@demo.test (enrol MFA on first login),
client.smith@demo.test (John Smith + Smith Trading Ltd; seeded document checklist, message and a due invoice),
client.jones@demo.test (Jones Family Trust). Portal users sign in with a password only (no MFA yet).

## Version notes (newer than most training data)
- **Next.js 16**: `src/proxy.ts` replaces middleware (Node runtime); request APIs (`headers()`,
  `cookies()`, `params`) are async; `cacheComponents` is deliberately OFF (all pages per-user).
  Read `node_modules/next/dist/docs/` before using unfamiliar APIs.
- **Prisma 7**: config in `prisma.config.ts` (datasource URL, seed); client generated to
  `src/generated/prisma` (import from `@/generated/prisma/client` / `.../enums`); uses the
  `@prisma/adapter-pg` driver adapter. Pinned to 7.10.x (npm `latest` is an 8.0 RC).
- **Auth.js v5 beta**, **Zod 4** (`z.email()`, `{ error }`), **otplib 13** (functional API),
  **Vitest 5** (`test.projects`, `vitest.config.mts`). Node 26 locally (Prisma warns but works);
  Dockerfile uses Node 24.
- **MinIO** no longer publishes images; compose uses `cgr.dev/chainguard/minio` (distroless, no
  console or `mc`), so bucket creation + default encryption is `scripts/storage-init.ts`.
- Login redirects once, straight to the role's home (`postLoginPath`): chained redirects inside a
  server action leave the browser URL stale. Login inputs are controlled because React 19 resets
  uncontrolled fields after a form action (breaks the MFA code step).
- New migrations: `pnpm db:migrate --name x` with Docker up. Hand-written SQL migrations
  (triggers, extensions) live alongside, e.g. `20261204000100_audit_append_only`.

## Architecture
```
src/app/(auth)        staff login, MFA, reset, invite
src/app/(staff)       staff UI
src/app/portal        client portal UI (own login + layout)
src/app/api           auth, file upload/URL issuing, webhooks only
src/features/<name>/  components/, server/service.ts, server/actions.ts, schemas.ts, policy.ts, tests
src/server/           db, authz, storage, crypto, mail, logger, env
src/integrations/     esign/, payments/, virus-scan/  (interface + stub implementation each)
prisma/seed/jurisdictions/<code>.ts   jurisdiction data (forms, deadline rules, holidays)
```

Portal features: `documents` (uploads, request checklists), `messages` (threads per job), `signatures`
(`EsignProvider`), `portal` (access, invites, status tracker). Uploads go through server actions (10 MB,
content-sniffed, sha256, key `clients/{clientId}/{year|general}/{category}/{uuid}`), then the virus-scan
hook. E-sign events are idempotent through `WebhookEvent` and only move status forward.
`STORAGE_DRIVER=memory` in integration tests; dev and e2e use MinIO.

Billing (`features/billing`): money math is pure in `money.ts` (integer cents, quantities in
hundredths, half-up per line and once for tax). Invoices are created per job as drafts; sending
assigns `INV-{year}-{seq}` from `InvoiceCounter` inside the send transaction, sets issue/due dates
and makes the invoice visible in the portal (`invoiceScope`: clients see SENT/PAID only). Payments
(manual or provider) settle through `settlePayment`; provider events go through `applyPaymentEvents`
(idempotent via `WebhookEvent`, PENDING → SUCCEEDED/FAILED compare-and-set, amount + currency
checked). PDFs are rendered on demand by `/api/invoices/[id]/pdf` (audited, no-store; standard
fonts need `toWinAnsi`). Billing staff need `billing:read`/`billing:write`, not document access.

Request flow: **UI → server action / route handler → service → Prisma**.
1. Parse input with the feature's Zod schema (never trust client input, including IDs).
2. `const ctx = await getAuthContext()` — resolves user, role, and (for clients) accessible clientIds.
3. Call `service.fn(ctx, input)`. **Services enforce authorisation themselves** via `policy.ts`
   and scoped query helpers; UI checks are cosmetic only.
4. Denied access to a resource → throw `NotFoundError` (404), not 403, to avoid ID enumeration.
   Pages wrap loads in `orNotFound(...)` (`src/server/not-found.ts`).
5. Forms: `useActionState` + `ActionState`; on error return `withValues(state, formData, omit)` so React 19's
   post-action reset doesn't wipe input (never echo secrets/tax IDs back).

UI: a link styled as a button is `<Link className={buttonVariants(...)}>`, not `<Button render={<Link/>}>`
(Base UI buttons must render a native `<button>`).
E2E staff sign-in: use `signInStaff`/`signInPartner`/`freshTotp` from `tests/e2e/helpers.ts` (TOTP replay protection
rejects a second login in the same 30s step).

## Security conventions (non-negotiable)
- Every service function takes `ctx: AuthContext` first. No Prisma calls from components or actions.
- Client-role queries MUST go through `scopeForClient(ctx)` helpers; add an isolation test for every new
  client-readable entity in `tests/integration/isolation/`.
- No sensitive data in URLs, query strings, logs, audit metadata or storage keys. Tax IDs are encrypted
  (`taxIdEnc`), searchable only via HMAC blind index (`taxIdHash`), displayed as last 4.
- File downloads only via short-lived (60s) presigned URLs issued by `api/files/[id]/url`, which audits.
  Files with `scanStatus != CLEAN` are never downloadable.
- Audit log is append-only (DB trigger). Write via `audit.record(ctx, action, {...})`.
  Action names: `domain.verb[.qualifier]`, e.g. `auth.login.failure`, `document.download`.
- Staff cannot access anything until MFA is enrolled.
- IDs are cuids; never expose sequential IDs (invoice numbers are display-only).
- Search params may carry names/emails (`?q=`); tax IDs are looked up only by POST (`findByTaxIdAction`).
- Combine scopes with `AND: [filter, scope]`, never `{ id, ...scope }` (a spread scope overwrites `id`/`clientId`).
- Job-level portal features go through `features/portal/server/access.ts`: `assertJobFeature` (staff need
  `client:readSensitive`, so admins see no documents or messages) and `loadJob` (scoped; NotFound otherwise).

## Domain conventions
- Jurisdiction rules are data (`Jurisdiction`, `TaxFormType`, `DeadlineRule`, `JurisdictionHoliday`).
  Never branch on a jurisdiction code in application code.
- Money: integer minor units (`*Cents`). Dates without time: `@db.Date`.
- Invoice "Overdue" and deadline "overdue" are computed, not stored.
- Engagement sign-off: reviewer must differ from preparer. Pipeline rules live in
  `features/engagements/workflow.ts` (pure; the board and the service share them): moving into
  In review IS the preparer sign-off, into Ready to sign IS the reviewer sign-off; moving back clears
  them; filing completes FILING deadlines. Status changes compare-and-set on the old status.
- Deadlines come from `features/deadlines/engine.ts` (pure, data-driven; month ends stay month ends).
  `taxYear` = calendar year the period ends in (UK 2025/26 = 2026); the period comes from
  `TaxFormType.periodBasis` (TAX_YEAR or the client's ACCOUNTING_PERIOD). "Today" = `firmToday()`
  (`FIRM_TIMEZONE`). Granted extensions move `dueDate`; `originalDueDate` keeps the rule date.
- Dates: `src/lib/dates.ts` (UTC-midnight Dates). Never use local-time Date methods for `@db.Date`.

## Role matrix (default)
| | Partner | Preparer | Admin | Client |
|---|---|---|---|---|
| Clients/jobs read+write | ✓ | ✓ | contact details only | own linked clients (read) |
| Tax IDs, documents | ✓ | ✓ | ✗ | own |
| Prepare/review sign-off | ✓ | ✓ | ✗ | ✗ |
| Billing | ✓ | read | ✓ | own invoices, pay |
| Users, jurisdictions, settings | ✓ | ✗ | ✓ | ✗ |

## Workflow
- Small focused commits, imperative messages (`feat(clients): add relationship editor`).
- End of each phase: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`, fix, summarise, stop for review.
- Ambiguous requirement → ask. Deferred item → BACKLOG.md.
- Accessibility: every input labelled, keyboard operable (incl. kanban), visible focus, WCAG AA contrast.

## Phases
1. Foundation — scaffold, compose, schema, seed, auth + MFA, RBAC, audit log
2. Client management
3. Workflow & deadlines
4. Client portal
5. Billing

Seed jurisdiction: **UK** (SA100, CT600, SA800, SA900).
