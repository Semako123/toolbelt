# Demo Runbook — Toolbelt Pitch

Step-by-step script for the 6-step live demo. Keep this open on your phone or a second screen during the pitch.

---

## Pre-flight checklist

Run through this 15 minutes before going on stage.

- [ ] `.env.local` is complete — all six vars set (Supabase URL + key, Squad key + merchant ID + base URL + beneficiary account, Anthropic key)
- [ ] `npm run dev` is running and `localhost:3000` loads in browser
- [ ] Supabase dashboard is open in a tab (to verify state if something goes wrong)
- [ ] Squad sandbox dashboard is open in a tab (to check webhook delivery logs)
- [ ] If demoing to judges who can't see `localhost`: ngrok is running, Squad webhook URL is updated to the ngrok URL (Settings → Webhooks in Squad dashboard)
- [ ] Seed data is loaded: run `npm run seed` and confirm output shows Tunde, Ade, Kemi IDs
- [ ] Two browser windows positioned side by side: Window A (worker view) and Window B (customer view)
- [ ] Window A: open `http://localhost:3000` — persona picker should show Tunde, Ade, Kemi
- [ ] Window B: open `http://localhost:3000` — same page, different session (use incognito or a second browser profile)
- [ ] Note down Tunde's Squad virtual account number from seed output (fallback if VA display breaks)

---

## Step 1 — Worker signup (Tunde)

**Narrative:** "Tunde is a plumber in Yaba. He just heard about Toolbelt. Let's watch him sign up."

**Action:** In Window A → navigate to `/worker/signup`

**What to type:**
- Phone: `08000000001` (or any unused Nigerian number — must not already be in DB)
- First name: `Tunde` / Last name: `Demo`
- Trade: Plumber
- BVN: `12345678901` (any 11 digits — sandbox is permissive)
- DOB: any past date
- Gender: Male
- Address: `22 Herbert Macaulay Way, Yaba, Lagos`

Click **Create my account**.

**Expected outcome:** Page transitions to `/worker/welcome` showing a GTBank virtual account number (10 digits). The number came from a real Squad API call.

**While it loads, say:** "We're calling Squad's API right now — creating a real virtual account number linked to this worker's identity."

**If this breaks:**
- Error "couldn't verify your BVN" → this is the sandbox BVN fallback kicking in, it should auto-retry. If it doesn't, note the va_pending and proceed — the seeded Tunde worker still works.
- Page never loads → check the dev server terminal for `[SQUAD]` errors. Fallback: skip to seeded Tunde by selecting him from the persona picker on the homepage.
- 409 "account already exists" → the number was already seeded. Navigate to `/` and select seeded Tunde instead.

---

## Step 2 — Customer search (Kemi finds Tunde)

**Narrative:** "Kemi's pipe burst. She opens Toolbelt and searches for a plumber."

**Action:** In Window B → navigate to `/find`

OR in Window B → from persona picker, select **Kemi** → page redirects to customer home → tap "Find a Tradesperson"

**What to type in search:** `plumber Yaba`

**Expected outcome:** Tunde (and other seeded plumbers) appear with their trust score, trade, and a "Book" button.

**While it loads, say:** "Every worker's trust score is built from real completed jobs and customer ratings — not a self-reported profile."

**If this breaks:**
- No results → seed data may be missing. Say "Let me pre-load the demo data" and run `npm run seed` in the terminal. Then retry the search.
- Wrong workers appear → normal, multiple plumbers were seeded. Point to Tunde specifically.

---

## Step 3 — Book and pay (Kemi books Tunde)

**Narrative:** "Kemi books Tunde for a pipe repair job — ₦8,000."

**Action:** In Window B → click **Book** next to Tunde → fill in the booking form:
- Description: `Fix burst pipe in kitchen`
- Address: `14 Bode Thomas St, Lagos`
- Amount: `8000` (in naira)

Click **Book job**.

**Expected outcome:** Redirected to `/customer/pay/<jobId>` showing Tunde's virtual account number and payment instructions. The "Simulate payment" button is visible.

**While it loads, say:** "The money goes into Tunde's Squad virtual account — but we hold it in escrow until the job is done. Tunde can't access it yet."

**If this breaks:**
- 400 validation error → check that amount is a round number (8000, not 8,000 with comma)
- Worker not found → Tunde's ID may not match. Select Tunde from the persona picker first to get the correct ID in the URL.

---

## Step 4 — Simulate payment (webhook fires)

**Narrative:** "Kemi transfers the money from her bank app. Watch what happens."

**Action:** In Window B (on the `/customer/pay/<jobId>?demo=1` page) → click **Simulate payment**

**Expected outcome:** The page polls for status. Within 2–3 seconds, it updates to show "Payment received — funds in escrow." The job status is now `escrow_held`.

**While it loads, say:** "Squad just called our webhook. We verified the signature, deduplicated the event, matched it to this job, and set the escrow flag. Tunde's funds are protected."

**If this breaks:**
- Button click does nothing → check the dev server terminal for `[demo/simulate-payment]` logs. The simulate route calls Squad's sandbox endpoint and falls back to directly flipping the job status if Squad's simulate API fails.
- Status never updates (stuck on "Waiting for payment") → open Supabase dashboard, find the job by ID, check if `status` is already `escrow_held`. If yes, manually refresh the page.
- ngrok is required: if Squad's simulate webhook never arrives, check that the ngrok URL is set as the webhook destination in the Squad sandbox dashboard.

---

## Step 5 — Job completion and escrow release

**Narrative:** "Tunde fixes the pipe. He marks it done. Kemi confirms — and watches the money arrive."

**Part A — Tunde marks complete:**

**Action:** Switch to Window A → navigate to `/worker/jobs/<jobId>` (get the job ID from the URL in Window B, or from the dashboard)

OR: From the dashboard `/worker/dashboard?as=<tundeId>` → tap the job in "Recent jobs" → tap **Mark job complete**

**Expected outcome:** Job status changes to "Awaiting confirmation."

**Part B — Kemi confirms:**

**Action:** Switch to Window B → navigate to `/customer/jobs/<jobId>` → tap the star rating → give 5 stars → add comment "Fixed it perfectly, very professional" → tap **Confirm job complete**

**Expected outcome:** Job marked complete. Tunde's wallet balance updates (with animation on the dashboard). Trust score recalculates — including the AI signal from Kemi's comment.

**While it loads, say:** "Kemi's 5-star rating and comment are feeding Tunde's trust score right now. Claude Haiku is reading the comment and producing an AI signal — a small multiplier on top of the rule-based score."

**If this breaks:**
- "Job must be awaiting confirmation" error → Tunde hasn't marked it complete yet. Go to Window A first.
- Payout log shows "falling back to wallet" → Tunde has no payout bank account configured (expected in demo). The wallet balance still updates — this is the graceful degradation working correctly.
- Wallet balance doesn't animate → refresh the dashboard. The number should be updated in the DB.

---

## Step 6 — Credit profile reveal (Ade)

**Narrative:** "Now let me show you why this matters. Meet Ade — she's been on Toolbelt for two years."

**Action:** In Window A → from homepage persona picker, select **Ade** → redirects to `/worker/dashboard?as=<adeId>` → tap **View credit profile** (or navigate to `/worker/credit?as=<adeId>`)

**Expected outcome:** Full credit scoring breakdown loads:
- Eligible (30 completed jobs > 20 threshold)
- Factors: 22 unique customers (−2%), 36% repeat rate (−2%), 0 disputes (−1%)
- Rate: 12% − 5% = 7% (floor 6%), shown as 7%
- Loan offer: up to ~₦170,000 (50% of ₦340k total volume)
- Three repayment options: 3-month, 6-month, 12-month
- Each factor shows a coloured reasoning chip (green = positive, red = negative)
- AI assessment section loads separately (may take 3–5 seconds): Claude Opus narrative about Ade's creditworthiness

**While it loads, say:** "Every single factor you can see. We show you exactly what's improving your score and what's holding it back. No black box. Ade can see that her repeat customers are worth 2 percentage points off her rate."

**If this breaks:**
- Credit profile shows "not eligible" → check Ade has 30 completed jobs in the DB. Open Supabase → jobs table, filter by worker_id = adeId, status = completed.
- AI assessment section never loads / shows error → `ANTHROPIC_API_KEY` may be missing. The rule-based score still shows — point to that as the core feature.
- Loan amount looks wrong → the cap is 50% of total_earnings_kobo. Verify Ade's total_earnings_kobo in the workers table matches what the seed script set.

---

## Resetting state for the next run

To reset between pitch runs:

```sql
-- In Supabase SQL Editor:
-- Delete jobs and transactions created during the demo (keeps seeded workers)
DELETE FROM transactions WHERE created_at > now() - interval '2 hours';
DELETE FROM jobs WHERE created_at > now() - interval '2 hours';

-- If you also want to delete the demo Tunde signup (not the seeded one):
-- DELETE FROM workers WHERE user_id IN (
--   SELECT id FROM users WHERE phone = '08000000001'
-- );
-- DELETE FROM users WHERE phone = '08000000001';
```

Then in a terminal:
```bash
npm run seed   # re-run to restore any seeded state that was mutated
```

Verify the persona picker on the homepage shows Tunde, Ade, and Kemi before the next run.
