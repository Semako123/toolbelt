# Toolbelt — Architecture

Technical deep-dive for engineers who want to understand how the system works end-to-end.

---

## System overview

```
Browser (mobile-first)
    │
    ├── Next.js App Router (app/)
    │     ├── Worker pages    /worker/*
    │     ├── Customer pages  /customer/*
    │     ├── Search          /find
    │     └── API routes      /api/*
    │               │
    │       ┌───────┴────────────────────────┐
    │       │                                │
    │    Supabase (Postgres)          Squad API (sandbox)
    │    5 tables                     Virtual accounts
    │    Auth disabled (demo)          Webhooks
    │    Realtime polling              Payouts
    │       │
    │    Anthropic Claude API
    │       ├── Haiku: trust score multiplier (on every job completion)
    │       └── Opus: credit narrative (on demand, cached 1hr)
    │
Squad webhook
    └── POST /api/webhooks/squad
          (Squad calls this when payment lands)
```

Money never leaves Squad's ledger until a job is completed and confirmed. The escrow is a status flag in our database — `jobs.status = 'escrow_held'` — not a separate account.

---

## Data model

Five tables. Schema in [`scripts/schema.sql`](../scripts/schema.sql).

```
users  ──┬──< workers   (1:1, worker-specific fields)
         │
         ├──< jobs (as customer_id)
         └──< jobs (as worker_id)
                │
                ├──< transactions  (payment log, payout log)
                └──< subcontracts  (optional split-payout)
```

**Key design choices:**

- `users` holds both workers and customers (`role: 'worker' | 'customer' | 'both'`). A customer can sign up to be a worker later without a new account.
- All money is `bigint` in kobo. **Never float for money.** `₦1 = 100 kobo`.
- `transactions` is append-only. It's the source of truth for credit scoring — never update rows, only insert.
- `workers.wallet_balance_kobo` is the fallback accumulator when Squad payouts fail. It can only go up unless the worker manually withdraws (P1 feature).
- `jobs.status` transitions are one-directional: `pending_payment → escrow_held → in_progress → awaiting_confirmation → completed`. The `disputed` and `cancelled` states are terminal exits.

---

## Tier framework

Workers move up tiers as they build history. Tiers are stored on `users.tier`.

| Tier | Name | Requirements | Unlocks |
|---|---|---|---|
| 0 | Unverified | Just signed up | Can receive jobs |
| 1 | Verified | BVN submitted + Squad VA created | Trust score displayed, searchable |
| 2 | Established | 20+ completed jobs | Credit profile unlocked |
| 3 | Elite | Not implemented in MVP | — |

All demo workers are Tier 1. Ade has 30 completed jobs, so she crosses the Tier 2 threshold for the credit unlock moment.

---

## Critical path walkthroughs

### Path A: Worker signup → Squad virtual account

```
1. Worker submits form → POST /api/worker/signup
2. Validate with Zod (phone regex, 11-digit BVN, etc.)
3. Check for duplicate phone → 409 if exists with VA
4. INSERT users row (role='worker', tier=1)
5. INSERT workers row (squad_customer_identifier = TOOLBELT_{uuid[:8]})
6. Call Squad POST /virtual-account
   - customer_identifier must be globally unique
   - DOB format: MM/DD/YYYY (Squad convention — convert from YYYY-MM-DD)
   - gender: '1'=male, '2'=female
   - beneficiary_account: our GTBank settlement account
7. Squad returns virtual_account_number (e.g. "0123456789")
8. UPDATE workers SET squad_virtual_account_number = va_number
9. Redirect to /worker/welcome?account=...

Failure modes:
- BVN validation fails in sandbox → sandboxTestBvn() generates a deterministic
  test BVN from the user's UUID (in dev only)
- Squad call succeeds but returns no VA → va_pending=true, user can retry
- Squad call throws → DB rows kept, user shown retry message
```

### Path B: Customer payment → Squad webhook → escrow flag

```
1. Customer sees VA payment instructions at /customer/pay/<jobId>
   (Two modes: VA bank transfer OR Squad Payment Modal)

VA path:
   Customer transfers money to worker's VA via their bank app.
   Squad detects the credit → POST /api/webhooks/squad

Modal path:
   Customer clicks "Pay with card/bank" → initiate-payment API creates
   a transaction_ref → Squad modal opens → customer pays →
   Squad fires charge_successful webhook to /api/webhooks/squad

Webhook handler (/api/webhooks/squad):
2. Read raw body as text (before any parsing — needed for HMAC)
3. Dispatch: charge_successful events go to handleChargeSuccessful()
   VA credit events go to the main VA path
4. HMAC-SHA512 verification (VA path only):
   hash_input = transaction_reference|va_number|currency|
                principal_amount|settled_amount|customer_identifier
   key = SQUAD_WEBHOOK_SECRET (falls back to SQUAD_API_KEY)
5. Deduplication: check transactions table for squad_transaction_reference
   → return 200 immediately if already seen (Squad retries are expected)
6. Find worker by va_number OR jobId encoded in transaction_ref
7. Find matching job: worker + amount + status='pending_payment'
8. UPDATE jobs SET status='escrow_held', paid_at=now()
9. INSERT transactions row (type='payment_in')
10. Return {response_code: 200, transaction_reference, response_description: "Success"}

IMPORTANT: Always return 200 to Squad — even on internal errors. If we return
4xx/5xx, Squad stops retrying and the webhook is lost.
```

### Path C: Job completion → trust score recalc (rule-based + AI)

```
1. Worker taps "Mark complete" → POST /api/jobs/<id>/complete
   Sets status → 'awaiting_confirmation'

2. Customer taps "Confirm + Rate" → POST /api/jobs/<id>/confirm
   a. Validate rating (1-5), customer_id matches job
   b. Save rating immediately — before any payout attempt (never lose a rating)
   c. Attempt Squad payout if worker has payout_bank_code + payout_account_number:
      i.   POST /payout/account/lookup (mandatory per Squad rules)
      ii.  Generate unique ref: ${SQUAD_MERCHANT_ID}_${jobId}_${Date.now()}
      iii. POST /payout/transfer
      iv.  If 424 or network error: POST /payout/requery with SAME ref
           (never generate a new ref — Squad uses this to deduplicate)
      v.   If nip_transaction_reference present → success, INSERT payout transaction
      vi.  If absent → one more requery → if still absent → fall back to wallet
   d. Fallback: always credit workers.wallet_balance_kobo if payout fails/absent
   e. UPDATE jobs SET status='completed'
   f. Update worker aggregate stats (jobs_completed, total_earnings_kobo)

3. Trust score recalculation:
   a. Fetch last 10 rated jobs for this worker
   b. recalculateTrustScore(): weighted average (newer ratings weigh more)
      + volume boost (min(0.3, jobs/100))
      + repeat customer boost (repeat_rate × 0.5)
   c. Call getAITrustMultiplier() — sends last 10 ratings + comments to Claude Haiku
      - multiplier is clamped to [0.85, 1.15] — cannot be gamed to absurd values
      - if ANTHROPIC_API_KEY absent or LLM fails → returns neutral (1.0)
   d. aiAdjustedScore = min(5, baseScore × aiMultiplier)
   e. UPDATE workers SET trust_score, ai_trust_multiplier
```

### Path D: Credit profile computation

```
GET /api/credit/profile?worker_id=<uuid>

1. Fetch workers row + all completed jobs
2. Derive WorkerFeatures:
   - jobs_completed (gate: must be ≥ 20)
   - unique_customers (count distinct customer_id)
   - repeat_customer_rate (customers with >1 job / total customers)
   - dispute_rate (disputed jobs / total jobs)
   - volume_consistency (stddev of monthly volumes, normalised to 0-1)
   - avg_customer_rating
   - total_volume_kobo (sum of amount_kobo on completed jobs)
3. calculateMonthlyEarnings(): 30-day actual + 90-day smoothed average
4. calculateAffordableRepayment(): 30% of max(30d, 90d_smoothed)
5. scoreCredit(features, maxMonthlyRepayment):
   - Ineligible if jobs < 20
   - Base rate: 12% monthly
   - Rate adjustments (each factor ±1 to ±3 percentage points):
     unique_customers ≥ 20 → -2%
     repeat_rate > 30% → -2%
     dispute_rate = 0 → -1%
     volume_consistency > 0.7 → -1%
   - Floor: 6% monthly (never below)
   - Cap: ₦200,000 (20,000,000 kobo)
   - Returns: eligible, max_loan_kobo, monthly_rate_percent, reasoning[], loan_options[3/6/12 month]
6. Separately: GET /api/credit/ai-assessment?worker_id=<uuid>
   - Calls Claude Opus with worker stats + customer comments
   - Returns: verdict, strengths[], risks[], behavioural_observations[], summary_for_worker
   - In-memory cache: 1 hour TTL per worker_id
   - Falls back to 503 if ANTHROPIC_API_KEY not set
```

---

## Squad API integration

**Base URL:** `https://sandbox-api-d.squadco.com`  
**Auth:** `Authorization: Bearer ${SQUAD_API_KEY}` on every call  
**All calls are in `lib/squad.ts` and wrapped in try/catch with `[SQUAD]` prefix logging.**

### Endpoints used

| Method | Path | Purpose | Notes |
|---|---|---|---|
| POST | `/virtual-account` | Create worker's bank account | `customer_identifier` must be unique |
| POST | `/virtual-account/simulate/payment` | Trigger fake payment (sandbox only) | Demo tool — hidden unless `?demo=1` |
| POST | `/payout/account/lookup` | Verify recipient bank account | Mandatory before every transfer |
| POST | `/payout/transfer` | Pay worker from Squad ledger | `amount` in naira (not kobo!) |
| POST | `/payout/requery` | Re-check ambiguous transfer | Use SAME ref as original transfer |
| GET | `/merchant/balance` | Our Squad ledger balance | Returns kobo |
| POST | `/transaction/initiate` | Create Squad Payment Modal session | Returns checkout_url |
| GET | `/transaction/verify/<ref>` | Check Modal payment status | Used in verify-payment route |

### Transaction reference rules

- Payout refs **must** start with `SQUAD_MERCHANT_ID`: `${SQUAD_MERCHANT_ID}_${jobId}_${Date.now()}`
- Payment Modal refs use our own format: `TOOLBELT_PAY_${jobId}_${Date.now()}`
- **Never reuse a ref**, even on retry — Squad uses it for deduplication. On network error, requery the original ref instead.
- A successful transfer is confirmed only when `nip_transaction_reference` is present in the response.

### Webhook signature verification (VA path)

```typescript
// Concatenate these fields from the webhook body, pipe-delimited:
const dataToHash = [
  payload.transaction_reference,
  payload.virtual_account_number,
  payload.currency,
  payload.principal_amount,   // string, e.g. "8000"
  payload.settled_amount,     // string
  payload.customer_identifier,
].join('|');

const generated = crypto
  .createHmac('sha512', WEBHOOK_SECRET)
  .update(dataToHash)
  .digest('hex');

const valid = generated === req.headers['x-squad-signature'];
```

`WEBHOOK_SECRET` defaults to `SQUAD_WEBHOOK_SECRET` env var, falls back to `SQUAD_API_KEY`. The `charge_successful` event (Payment Modal) has a different payload shape and we skip the signature check for it in sandbox.

---

## AI integration

### Trust score multiplier (`getAITrustMultiplier` in `lib/credit.ts`)

Called on every job completion. Sends the last 10 ratings + comments to Claude Haiku and asks it to produce a multiplier between 0.85 and 1.15 using forced tool use (`tool_choice: { type: 'tool', name: 'set_multiplier' }`).

**Why bounded:** 0.85–1.15 limits the AI's influence to ±15%. A worker with a base score of 4.0 can reach at most 4.6 from the AI signal — the bulk of the score still comes from the rule-based calculation. This prevents prompt injection via customer comments from meaningfully gaming the score.

**Fallback:** If `ANTHROPIC_API_KEY` is absent, the LLM call throws, or no feedback exists → returns neutral multiplier (1.0, signal='neutral'). Job completion never blocks on the AI call.

**What it reads:** rating values, comment text (warmth, specificity, red flags hidden in praise), rating trend over time, repeat rate, dispute rate.

### Credit narrative (`/api/credit/ai-assessment`)

On-demand when a worker views their credit profile. Calls Claude Opus with:
- Worker stats (jobs, earnings, trust score, dispute count)
- Last 20 customer comments

Returns a structured assessment: `verdict`, `strengths[]`, `risks[]`, `behavioural_observations[]`, `summary_for_worker` (plain language addressed directly to the worker).

Responses are cached in-memory (module-level Map) for 1 hour per worker_id to avoid repeated Opus calls during a demo session.

---

## Graceful degradation

| Failure | Behaviour |
|---|---|
| Squad VA creation fails | DB rows kept, `va_pending=true` returned. Worker can retry by re-submitting signup. |
| Squad payout throws (424, network) | Re-query with original ref. If still ambiguous, credit `workers.wallet_balance_kobo`. Job always completes. |
| AI trust call fails | Neutral multiplier (1.0) used. Trust score recalcs without AI adjustment. |
| AI credit call fails | `/api/credit/ai-assessment` returns 503. The credit page shows rule-based score only. |
| Webhook duplicate | Deduplication on `squad_transaction_reference`. Returns 200 immediately. |
| Webhook processing error | Always return 200 to Squad — internal errors must not stop retries. |
