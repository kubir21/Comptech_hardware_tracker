# Comptech Field Tracker

Mobile web app (PWA) for Comptech's hardware engineers: proof of arrival, proof of delivery or
repair, and a PDF receipt. Project decisions, commands and status are in [AGENTS.md](AGENTS.md).

## Local setup
```bash
cp .env.example .env          # set DEV_SEED_PASSWORD, OTP_SECRET and OUTBOX_KEY (commands are in the file)
createdb comptech_field && createdb comptech_field_test
pnpm install
pnpm db:migrate
pnpm seed:dev                 # dev admin and two engineers (see scripts/seed-dev.ts)
pnpm dev                      # http://localhost:3000
```
Requires Node 22+ and PostgreSQL 15+.
