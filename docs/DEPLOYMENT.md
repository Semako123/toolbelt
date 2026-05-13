# Deployment — Vercel

How to deploy Toolbelt to production (or a stable demo URL for the pitch).

---

## Vercel project setup

1. Push the repo to GitHub
2. Go to [vercel.com](https://vercel.com) → New Project → Import the repo
3. Framework preset: **Next.js** (auto-detected)
4. Root directory: `.` (leave default)
5. Build command: `npm run build` (default)
6. Output directory: `.next` (default)

---

## Environment variables

In Vercel → Project Settings → Environment Variables, add all of the following. Set scope to **Production** (and **Preview** if you want preview deploys to work).

| Variable | Where to get it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → Settings → API → anon/public key |
| `SQUAD_API_KEY` | Squad merchant dashboard → API Keys |
| `SQUAD_MERCHANT_ID` | The prefix you use for transfer transaction references (e.g. `TOOLBELT`) |
| `SQUAD_BASE_URL` | `https://sandbox-api-d.squadco.com` (sandbox) or `https://api-d.squadco.com` (live) |
| `SQUAD_BENEFICIARY_ACCOUNT` | Your GTBank settlement account number in Squad |
| `NEXT_PUBLIC_SQUAD_PUBLIC_KEY` | Squad dashboard → API Keys → public key (`test_pk_...` for sandbox) |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `NEXT_PUBLIC_APP_URL` | Your Vercel deployment URL, e.g. `https://toolbelt.vercel.app` |

After adding variables, trigger a redeploy: Deployments → the latest deployment → Redeploy.

---

## Update Squad webhook URL

Squad sends payment notifications to a webhook URL. After deployment, update it to point at Vercel instead of ngrok.

1. Open your Squad sandbox merchant dashboard
2. Go to **Settings → Webhooks**
3. Set the webhook URL to: `https://<your-vercel-domain>/api/webhooks/squad`
4. Save

If Squad asks for a webhook secret, set `SQUAD_WEBHOOK_SECRET` in Vercel env vars to the same value. If no separate secret is configured, the handler falls back to verifying with `SQUAD_API_KEY`.

---

## Seed the database

The seed script runs against whichever Supabase project your env vars point at. To seed production/staging:

```bash
# Make sure .env.local points at the target Supabase project, then:
npm run seed
```

The seeder is idempotent — safe to run again if workers already exist (it checks before inserting).

After seeding, verify in Supabase → Table Editor:
- `users` has Tunde, Ade, Kemi, and three additional workers
- `workers` has squad_virtual_account_number set for Tunde and Ade
- `jobs` has 12 rows for Tunde, 30 for Ade with `status = 'completed'`
- `transactions` has 30 rows for Ade (one per job)

---

## Smoke test after deployment

Run through these checks against the live URL:

```
1. GET https://<domain>/api/health           → {"status":"ok"}
2. GET https://<domain>/find                  → search page loads
3. GET https://<domain>/worker/signup         → signup form renders
4. GET https://<domain>/?                     → persona picker loads (shows seeded personas)
```

Then run the quick API test script against the live URL:

```bash
BASE_URL=https://<your-domain> npx tsx scripts/test-api.ts
```

Check that signup, job creation, and the credit profile endpoint all return 200.

---

## Notes

- The Squad Payment Modal requires `NEXT_PUBLIC_SQUAD_PUBLIC_KEY`. Without it, the modal-based payment path falls back to VA instructions only — the demo still works via the simulate button.
- The AI credit assessment (`/api/credit/ai-assessment`) adds 3–8 seconds on first call per worker. Subsequent calls within 1 hour are served from the in-memory cache. The first judge to open Ade's credit profile will see the spinner; reload is instant.
- Vercel's serverless functions have a 10-second default timeout. The `/api/jobs/<id>/confirm` route (payout + trust score + AI) can approach this limit if Squad is slow. If you see timeouts, upgrade to Vercel Pro (60s function timeout) before the pitch.
