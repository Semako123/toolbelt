# Toolbelt

A worker-first platform that turns every completed trade job into a verified reputation point and a credit data asset — built for Nigeria's 92 million informal workers.

---

## The problem

92% of employed Nigerians work in the informal economy. Their income is invisible to the financial system because they transact in cash. A Lagos plumber who fixes 500 pipes over three years has no proof of income, no credit history, and no way to finance the better tools that would let him take bigger jobs. He earns well but cannot borrow.

At the same time, customers can't verify who they're letting into their homes. There is no portable reputation. Every worker starts from zero with every new customer.

---

## The solution

Toolbelt makes the job the data point. When a customer pays for a job through a worker's Squad virtual account, that transaction simultaneously:

1. **Builds a portable trust score** — visible to future customers, based on real completed jobs and verified ratings
2. **Accumulates a credit profile** — an alternative-data ledger of income, reliability, and customer relationships

After 20 verified jobs, workers unlock a transparent credit score breakdown and can receive loan offers for tool financing. Every factor in the score is shown explicitly — no black box, no unexplained decisions. Workers can see exactly what is helping them and what is holding them back.

> Built for **Squad Hackathon 3.0, Challenge 2**

---

## Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14 (App Router, TypeScript) |
| Styling | Tailwind CSS — mobile-first, `max-w-md` container |
| Database | Supabase (Postgres + Realtime) |
| Payments | Squad API — virtual accounts, webhooks, payouts |
| AI signals | Anthropic Claude (Haiku for trust multiplier, Opus for credit narrative) |
| Icons | Lucide React |
| Validation | Zod |
| Deployment | Vercel |

---

## Quick start

### 1. Clone and install

```bash
git clone <repo-url>
cd toolbelt
npm install
```

### 2. Set up environment variables

```bash
cp .env.local.example .env.local
```

Fill in `.env.local`:

```env
# Supabase — get these from your Supabase project → Settings → API
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=eyJ...

# Squad sandbox — get from your Squad merchant dashboard
SQUAD_API_KEY=sandbox_sk_...
SQUAD_MERCHANT_ID=TOOLBELT               # prefixes all payout transaction_references
SQUAD_BASE_URL=https://sandbox-api-d.squadco.com
SQUAD_BENEFICIARY_ACCOUNT=0123456789    # your GTBank settlement account number
NEXT_PUBLIC_SQUAD_PUBLIC_KEY=test_pk_...

# Anthropic — get from https://console.anthropic.com
ANTHROPIC_API_KEY=sk-ant-...

# App base URL (used for Squad callback URLs)
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

### 3. Set up the database

Open your Supabase project → SQL Editor → New query. Paste and run the contents of [`scripts/schema.sql`](scripts/schema.sql).

### 4. Seed demo data

```bash
npm run seed
```

This creates Tunde (12 jobs), Ade (30 jobs, credit-eligible), Kemi (customer), and three additional workers. Safe to run multiple times — fully idempotent.

### 5. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Demo flow

The pitch runs through six steps, all in one browser session:

| Step | Who | Action | What happens |
|---|---|---|---|
| 1 | **Tunde** | Signs up at `/worker/signup` | Squad VA number appears (real API call) |
| 2 | **Kemi** | Searches "plumber Yaba" at `/find` | Tunde appears with trust score |
| 3 | **Kemi** | Books Tunde for ₦8,000 | Sees VA payment instructions |
| 4 | **Kemi** | Clicks "Simulate payment" on `/customer/pay/<id>?demo=1` | Webhook fires → job shows "Escrow held" |
| 5 | **Tunde** → **Kemi** | Tunde marks complete → Kemi confirms with 5 stars | Escrow releases, wallet animates, trust score updates with AI signal |
| 6 | **Ade** | Views credit profile at `/worker/credit` | Full scoring breakdown → ₦180k offer at 8% monthly |

---

## Project structure

```
app/
  api/                    API route handlers (all backend logic)
    webhooks/squad/       HMAC-verified Squad webhook receiver
    jobs/[id]/confirm/    Escrow release + payout orchestration
    credit/               Rule-based profile + AI narrative endpoints
    worker/signup/        Creates user + calls Squad VA API
  worker/                 Worker-facing pages (dashboard, credit, jobs)
  customer/               Customer-facing pages (book, pay, confirm)
  find/                   Public worker search

lib/
  squad.ts                Typed Squad API client (all 8 endpoints)
  credit.ts               scoreCredit() + AI trust multiplier (getAITrustMultiplier)
  utils.ts                formatNaira(), verifySquadWebhook(), generateTransferReference()
  supabase.ts             Supabase client singleton
  types.ts                Shared TypeScript types

scripts/
  schema.sql              Full Postgres schema — paste into Supabase SQL Editor
  seed.ts                 Idempotent demo data seeder
  test-api.ts             End-to-end API smoke tests
  test-endpoints.ts       Individual endpoint tests

docs/
  ARCHITECTURE.md         Technical deep-dive: data flows, Squad integration, AI design
  DEMO_RUNBOOK.md         Step-by-step pitch script with recovery lines
  DEPLOYMENT.md           Vercel deployment and production checklist
```

---

## Deeper docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design, critical data flows, Squad API integration, AI signal design
- [`docs/DEMO_RUNBOOK.md`](docs/DEMO_RUNBOOK.md) — step-by-step pitch script with recovery lines
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Vercel deployment and production checklist
- [`04_claude_code_briefing.md`](04_claude_code_briefing.md) — full architecture decisions, Squad API details, scoring algorithms
- [`05_page_specification.md`](05_page_specification.md) — every route, priority tier, layout, and data sources
