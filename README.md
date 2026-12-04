# CRM Portal

Practice management CRM and client portal for tax professionals. Staff (Partner, Preparer, Admin)
manage clients, returns, deadlines and billing; clients upload documents, message the firm, sign
forms and pay invoices.

See [CLAUDE.md](CLAUDE.md) for architecture and conventions, [BACKLOG.md](BACKLOG.md) for deferred work.

## Quick start

Requirements: Node 24+, pnpm, Docker Desktop.

```bash
cp .env.example .env        # replace the secrets (see comments in the file)
docker compose up -d
pnpm install
pnpm db:setup         # migrations, storage bucket (encrypted), seed
pnpm dev
```

- Staff: http://localhost:3000/login — `partner@demo.test` or `reviewer@demo.test` (MFA pre-enrolled;
  add `E2E_TOTP_SECRET` from `.env` to an authenticator app), or `preparer@demo.test` (set up MFA on
  first login). Sign-off needs two different people, so use partner + reviewer to try the workflow.
- Clients: http://localhost:3000/portal/login — `client.smith@demo.test`.
- Password for all demo users: `SEED_PASSWORD` in `.env`.
- Emails (invites, password resets): http://localhost:8025

## Tests

```bash
pnpm lint && pnpm typecheck
pnpm test:unit
pnpm test:integration   # needs docker compose (postgres-test)
pnpm test:e2e           # needs docker compose; first run: pnpm exec playwright install chromium
```
