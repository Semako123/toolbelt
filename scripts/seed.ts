#!/usr/bin/env node
/**
 * Demo data seeder — idempotent, safe to run multiple times.
 *
 * Preferred:  npm run seed                 (uses --env-file=.env.local)
 * Direct:     npx tsx scripts/seed.ts      (loads .env.local manually below)
 *
 * Workers seeded: Tunde (plumber, Yaba), Ade (plumber, Surulere, credit-eligible),
 * Bola (electrician), Chidi (painter), Femi (plumber).
 * Customer: Kemi + 22 unique customers for Ade's job history.
 *
 * Note: Ade gets 30 completed jobs (not 22) because having BOTH 22 unique customers
 * AND 35% repeat rate requires 30 total jobs: 22 first-time bookings + 8 repeat bookings
 * from 8 of those 22 customers. This is the minimum to satisfy both credit score thresholds
 * (unique_customers >= 20 AND repeat_customer_rate > 0.3).
 */

// ─── Load .env.local before any env-dependent code ───────────────────────────
// This fires even when running via `npx tsx scripts/seed.ts` without --env-file.
import { readFileSync } from 'node:fs';
try {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (k && !(k in process.env)) process.env[k] = v;
  }
} catch { /* .env.local absent — fine when --env-file was already passed */ }

import { createClient } from '@supabase/supabase-js';

// ─── Clients (created after env is loaded) ────────────────────────────────────
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// ─── Squad helper (reads env lazily at call time) ─────────────────────────────
async function squadPost(
  path: string,
  body: Record<string, unknown>
): Promise<{ data?: Record<string, unknown> }> {
  const res = await fetch(
    `${process.env.SQUAD_BASE_URL ?? 'https://sandbox-api-d.squadco.com'}${path}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.SQUAD_API_KEY ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  const json = await res.json() as { data?: Record<string, unknown> };
  console.log(`  [SQUAD] POST ${path} → ${res.status}`);
  if (!res.ok) throw new Error(`[SQUAD] ${path} failed (${res.status}): ${JSON.stringify(json)}`);
  return json;
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function spreadDates(count: number, daysAgoStart: number, daysAgoEnd: number): string[] {
  const now = Date.now();
  const start = now - daysAgoStart * 86_400_000;
  const end = now - daysAgoEnd * 86_400_000;
  const window = end - start;
  return Array.from({ length: count }, (_, i) => {
    const base = start + (i / count) * window;
    const jitter = (Math.random() - 0.5) * (window / count) * 0.8;
    return new Date(Math.min(Math.max(base + jitter, start), end)).toISOString();
  });
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── DB helpers ───────────────────────────────────────────────────────────────

interface UserInput {
  phone: string;
  name: string;
  role: 'worker' | 'customer' | 'both';
  tier?: number;
  bvn?: string;
  dob?: string;
  gender?: string;
  address?: string;
}

async function upsertUser(data: UserInput): Promise<string> {
  const { data: user, error } = await supabase
    .from('users')
    .upsert(data, { onConflict: 'phone' })
    .select('id')
    .single();
  if (error) throw new Error(`upsertUser(${data.phone}): ${error.message}`);
  return user.id as string;
}

async function getExistingVa(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('workers')
    .select('squad_virtual_account_number')
    .eq('user_id', userId)
    .maybeSingle();
  return (data as { squad_virtual_account_number: string | null } | null)
    ?.squad_virtual_account_number ?? null;
}

// Returns true when the VA number looks like a real Squad sandbox account,
// not the legacy placeholder values (0000000001..0000000005) from old seeds.
function isRealVa(va: string | null): boolean {
  return !!va && !/^0{9}\d$/.test(va);
}

interface VaParams {
  first_name: string;
  last_name: string;
  mobile_num: string;
  email: string;
  bvn: string;
  dob: string;  // MM/DD/YYYY
  address: string;
  gender: '1' | '2';
}

async function ensureVirtualAccount(
  userId: string,
  existingVa: string | null,
  params: VaParams
): Promise<{ va: string | null; customerId: string }> {
  // Deterministic customer_identifier derived from user UUID
  const customerId = `TOOLBELT_${userId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

  if (isRealVa(existingVa)) {
    console.log(`  VA already exists: ${existingVa} — skipping Squad call`);
    return { va: existingVa!, customerId };
  }

  try {
    const resp = await squadPost('/virtual-account', {
      customer_identifier: customerId,
      beneficiary_account: process.env.SQUAD_BENEFICIARY_ACCOUNT ?? '',
      ...params,
    });

    const va = resp.data?.virtual_account_number as string | undefined;
    if (!va) throw new Error(`no virtual_account_number in Squad response`);
    console.log(`  VA created: ${va}`);
    return { va, customerId };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('account opening limit')) {
      console.warn(`  ⚠ Squad sandbox account-opening limit reached — VA set to null.`);
      console.warn(`    Run seed again after Squad resets the limit, or contact habaripay support.`);
    } else {
      console.warn(`  ⚠ Squad VA creation failed: ${msg}`);
    }
    return { va: null, customerId };
  }
}

async function upsertWorker(data: {
  user_id: string;
  trade: string;
  squad_customer_identifier: string;
  squad_virtual_account_number: string | null;
  trust_score: number;
  jobs_completed: number;
  total_earnings_kobo: number;
  wallet_balance_kobo: number;
  payout_bank_code?: string | null;
  payout_account_number?: string | null;
  payout_account_name?: string | null;
  payout_verified_at?: string | null;
}): Promise<void> {
  const { error } = await supabase
    .from('workers')
    .upsert(data, { onConflict: 'user_id' });
  if (error) throw new Error(`upsertWorker(${data.user_id}): ${error.message}`);
}

async function clearJobsForWorker(workerId: string): Promise<void> {
  const { data: rows } = await supabase
    .from('jobs')
    .select('id')
    .eq('worker_id', workerId);

  if (rows && rows.length > 0) {
    const ids = (rows as { id: string }[]).map((r) => r.id);
    await supabase.from('subcontracts').delete().in('job_id', ids);
    await supabase.from('transactions').delete().in('job_id', ids);
  }
  await supabase.from('transactions').delete().eq('worker_id', workerId);
  await supabase.from('jobs').delete().eq('worker_id', workerId);
}

// ─── Seed ─────────────────────────────────────────────────────────────────────

async function seed() {
  console.log('Seeding Toolbelt demo data…\n');

  // ── Kemi — primary demo customer ──────────────────────────────────────────
  const kemiId = await upsertUser({
    phone: '08011110010',
    name: 'Kemi Okonkwo',
    role: 'customer',
    address: 'Yaba, Lagos',
  });
  console.log('✓ Kemi (customer):', kemiId);

  // ── TUNDE — Tier-1 plumber, Yaba, 12 jobs, ₦96,000 earnings ──────────────
  const tundeId = await upsertUser({
    phone: '08011110001',
    name: 'Tunde Adebayo',
    role: 'worker',
    tier: 1,
    bvn: '22300000001',
    dob: '1990-07-19',
    gender: '1',
    address: '22 Herbert Macaulay Way, Yaba, Lagos',
  });

  const tundeExistingVa = await getExistingVa(tundeId);
  const { va: tundeVa, customerId: tundeCi } = await ensureVirtualAccount(
    tundeId,
    tundeExistingVa,
    {
      first_name: 'Tunde',
      last_name: 'Adebayo',
      mobile_num: '08011110001',
      email: 'tunde@toolbelt.ng',
      bvn: '22300000001',
      dob: '07/19/1990',
      address: '22 Herbert Macaulay Way, Yaba, Lagos',
      gender: '1',
    }
  );

  // Payout account — Squad's published sandbox test credentials.
  // We attempt a live lookup; if the merchant doesn't have payout permissions yet
  // (Squad returns 400 "not eligible"), we fall back to the known account name
  // from Squad's own docs so the payout flow is exercised during the demo.
  const PAYOUT_BANK_CODE = '000013';       // GTBank
  const PAYOUT_ACCOUNT_NUMBER = '0933384111';
  const PAYOUT_ACCOUNT_NAME_FALLBACK = 'TUNDE ADEBAYO'; // Squad sandbox test account holder
  let tundePayoutName: string | null = null;
  try {
    const lookupResp = await squadPost('/payout/account/lookup', {
      bank_code: PAYOUT_BANK_CODE,
      account_number: PAYOUT_ACCOUNT_NUMBER,
    });
    tundePayoutName = (lookupResp.data?.account_name as string | undefined) ?? null;
    console.log(`  Payout lookup → account_name: "${tundePayoutName}"`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('not eligible')) {
      // Squad sandbox payout not yet approved for this merchant.
      // Use the known name so payout fields are populated and the flow is exercised.
      tundePayoutName = PAYOUT_ACCOUNT_NAME_FALLBACK;
      console.warn(`  ⚠ Payout lookup: merchant not eligible (sandbox permission) — using fallback name`);
    } else {
      console.warn(`  ⚠ Payout lookup failed: ${msg} — payout fields left null`);
    }
  }

  await upsertWorker({
    user_id: tundeId,
    trade: 'plumber',
    squad_customer_identifier: tundeCi,
    squad_virtual_account_number: tundeVa,
    trust_score: 4.6,
    jobs_completed: 12,
    total_earnings_kobo: 9_600_000,  // ₦96,000
    wallet_balance_kobo: 4_750_000,  // ₦47,500
    payout_bank_code: tundePayoutName ? PAYOUT_BANK_CODE : null,
    payout_account_number: tundePayoutName ? PAYOUT_ACCOUNT_NUMBER : null,
    payout_account_name: tundePayoutName,
    payout_verified_at: tundePayoutName ? new Date().toISOString() : null,
  });

  await clearJobsForWorker(tundeId);

  // 12 jobs summing to ₦96,000 (9,600,000 kobo): 4×₦5k + 4×₦8k + 4×₦11k
  const tundeAmounts = shuffle([
    ...Array(4).fill(500_000),   // ₦5,000 each
    ...Array(4).fill(800_000),   // ₦8,000 each
    ...Array(4).fill(1_100_000), // ₦11,000 each
  ]); // sum = 2M + 3.2M + 4.4M = 9,600,000 ✓

  const tundeRatings = [5, 4, 5, 5, 4, 5, 5, 4, 5, 5, 4, 5];
  const tundeDates = spreadDates(12, 180, 7);
  const tundeDescriptions = ['pipe repair', 'drainage fix', 'tap installation', 'toilet repair', 'water heater'];

  for (let i = 0; i < 12; i++) {
    const { error } = await supabase.from('jobs').insert({
      customer_id: kemiId,
      worker_id: tundeId,
      description: `Plumbing — ${tundeDescriptions[i % 5]}`,
      address: 'Yaba, Lagos',
      amount_kobo: tundeAmounts[i],
      status: 'completed',
      customer_rating: tundeRatings[i],
      created_at: tundeDates[i],
      paid_at: tundeDates[i],
      completed_at: tundeDates[i],
    });
    if (error) console.warn(`  Tunde job ${i + 1} warning:`, error.message);
  }

  console.log(`✓ Tunde: ${tundeId} | VA: ${tundeVa} | 12 jobs`);

  // ── ADE — Tier-1 plumber, Surulere, 30 jobs, credit-eligible ─────────────
  //
  // 30 jobs = 22 first-time bookings + 8 repeat bookings (from 8 of the 22 customers).
  // This satisfies BOTH credit thresholds simultaneously:
  //   unique_customers = 22  ≥ 20  → -2% rate
  //   repeat_customer_rate = 8/22 ≈ 36% > 30%  → -2% rate
  // Plus zero disputes (-1%) gives finalRate = 12 - 2 - 2 - 1 = 7%.
  //
  const adeId = await upsertUser({
    phone: '08011110002',
    name: 'Ade Okafor',
    role: 'worker',
    tier: 1,
    bvn: '22300000002',
    dob: '1987-03-15',
    gender: '1',
    address: '5 Bode Thomas Street, Surulere, Lagos',
  });

  const adeExistingVa = await getExistingVa(adeId);
  const { va: adeVa, customerId: adeCi } = await ensureVirtualAccount(
    adeId,
    adeExistingVa,
    {
      first_name: 'Ade',
      last_name: 'Okafor',
      mobile_num: '08011110002',
      email: 'ade@toolbelt.ng',
      bvn: '22300000002',
      dob: '03/15/1987',
      address: '5 Bode Thomas Street, Surulere, Lagos',
      gender: '1',
    }
  );

  await upsertWorker({
    user_id: adeId,
    trade: 'plumber',
    squad_customer_identifier: adeCi,
    squad_virtual_account_number: adeVa,
    trust_score: 4.8,
    jobs_completed: 30,
    total_earnings_kobo: 34_000_000,  // ₦340,000
    wallet_balance_kobo: 8_500_000,   // ₦85,000
  });

  // 22 unique customers for Ade's job history
  const adeCustomerNames = [
    'Chuka', 'Ngozi', 'Emeka', 'Adaeze', 'Seun',
    'Toyin', 'Bisi', 'Fola', 'Amaka', 'Dayo',
    'Efe', 'Gbenga', 'Ifeoma', 'Jide', 'Kola',
    'Lola', 'Musa', 'Nkem', 'Ola', 'Pemi',
    'Remi', 'Sola',
  ];
  const adeCustomerIds: string[] = [];
  for (let i = 0; i < 22; i++) {
    const id = await upsertUser({
      phone: `0809900${String(i + 1).padStart(4, '0')}`,
      name: `${adeCustomerNames[i]} Customer`,
      role: 'customer',
    });
    adeCustomerIds.push(id);
  }

  // Job sequence: customers 0-7 book twice (8 repeat), customers 8-21 book once (14 singles)
  // Total = 8×2 + 14×1 = 16 + 14 = 30 ✓, unique = 22 ✓
  const jobCustomers: string[] = [
    ...adeCustomerIds.slice(0, 8),   // first visit from repeat customers
    ...adeCustomerIds.slice(8, 22),  // single-visit customers (14)
    ...adeCustomerIds.slice(0, 8),   // second visit from repeat customers
  ];

  // 30 amounts summing to 34,000,000 kobo (₦340,000):
  // 8×₦5k + 10×₦10k + 8×₦15k + 4×₦20k  →  4M + 10M + 12M + 8M = 34M ✓
  const adeAmounts = shuffle([
    ...Array(8).fill(500_000),   // ₦5,000
    ...Array(10).fill(1_000_000), // ₦10,000
    ...Array(8).fill(1_500_000),  // ₦15,000
    ...Array(4).fill(2_000_000),  // ₦20,000
  ]);

  const adeRatings = [5, 5, 5, 4, 5, 5, 5, 4, 5, 5, 5, 4, 5, 5, 5, 4, 5, 5, 5, 5, 4, 5, 5, 5, 4, 5, 5, 5, 4, 5];
  const adeDates = spreadDates(30, 120, 5); // spread over ~4 months
  const adeDescriptions = ['pipe repair', 'tap installation', 'drainage fix', 'toilet repair', 'water heater'];

  await clearJobsForWorker(adeId);

  for (let i = 0; i < 30; i++) {
    const { data: jobRow, error } = await supabase
      .from('jobs')
      .insert({
        customer_id: jobCustomers[i],
        worker_id: adeId,
        description: `Plumbing — ${adeDescriptions[i % 5]}`,
        address: 'Surulere, Lagos',
        amount_kobo: adeAmounts[i],
        status: 'completed',
        customer_rating: adeRatings[i],
        created_at: adeDates[i],
        paid_at: adeDates[i],
        completed_at: adeDates[i],
      })
      .select('id')
      .single();
    if (error) {
      console.warn(`  Ade job ${i + 1} warning:`, error.message);
      continue;
    }

    // Seed matching transaction so calculateMonthlyEarnings() returns real cash-flow data
    const { error: txError } = await supabase.from('transactions').insert({
      job_id: (jobRow as { id: string }).id,
      worker_id: adeId,
      squad_transaction_reference: `SEED_ADE_TX_${i + 1}`,
      squad_virtual_account_number: adeVa ?? '0000000000',
      type: 'payment_in',
      principal_amount_kobo: adeAmounts[i],
      settled_amount_kobo: adeAmounts[i],
      fee_kobo: 0,
      sender_name: `${adeCustomerNames[i % adeCustomerNames.length]} Customer`,
      created_at: adeDates[i],
    });
    if (txError) console.warn(`  Ade tx ${i + 1} warning:`, txError.message);
  }

  console.log(`✓ Ade: ${adeId} | VA: ${adeVa} | 30 jobs + transactions (22 unique customers, 8 repeat)`);

  // ── Additional workers — search result filler ─────────────────────────────
  const extras = [
    {
      phone: '08011110003', name: 'Bola Ajayi', address: 'Ikeja, Lagos',
      trade: 'electrician', trust: 4.4, jobs: 5, earnings: 2_500_000,
      bvn: '22300000003', dob: '01/10/1992', dobDb: '1992-01-10', gender: '2' as const,
      firstName: 'Bola', lastName: 'Ajayi', email: 'bola@toolbelt.ng',
    },
    {
      phone: '08011110004', name: 'Chidi Eze', address: 'Lekki, Lagos',
      trade: 'painter', trust: 4.1, jobs: 7, earnings: 4_200_000,
      bvn: '22300000004', dob: '09/22/1988', dobDb: '1988-09-22', gender: '1' as const,
      firstName: 'Chidi', lastName: 'Eze', email: 'chidi@toolbelt.ng',
    },
    {
      phone: '08011110005', name: 'Femi Ogundimu', address: 'Isale Eko, Lagos',
      trade: 'plumber', trust: 3.8, jobs: 3, earnings: 1_500_000,
      bvn: '22300000005', dob: '04/30/1995', dobDb: '1995-04-30', gender: '1' as const,
      firstName: 'Femi', lastName: 'Ogundimu', email: 'femi@toolbelt.ng',
    },
  ];

  for (const w of extras) {
    const id = await upsertUser({
      phone: w.phone, name: w.name, role: 'worker', tier: 1,
      bvn: w.bvn, dob: w.dobDb, gender: w.gender, address: w.address,
    });
    const existingVa = await getExistingVa(id);
    const { va, customerId: ci } = await ensureVirtualAccount(id, existingVa, {
      first_name: w.firstName, last_name: w.lastName,
      mobile_num: w.phone, email: w.email,
      bvn: w.bvn, dob: w.dob, address: w.address,
      gender: w.gender,
    });
    await upsertWorker({
      user_id: id, trade: w.trade,
      squad_customer_identifier: ci,
      squad_virtual_account_number: va,
      trust_score: w.trust,
      jobs_completed: w.jobs,
      total_earnings_kobo: w.earnings,
      wallet_balance_kobo: 0,
    });
    console.log(`✓ ${w.name}: ${id} | VA: ${va}`);
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('\n────────────────────────────────────────────────────────');
  console.log('Seed complete! IDs for demo use:');
  console.log(`  Tunde  ${tundeId}  VA: ${tundeVa}`);
  console.log(`  Ade    ${adeId}  VA: ${adeVa}`);
  console.log(`  Kemi   ${kemiId}`);
  console.log('────────────────────────────────────────────────────────');
  console.log('\nCredit score preview for Ade:');
  console.log('  unique_customers  = 22  (≥20 → -2% rate)');
  console.log('  repeat_rate       = 8/22 ≈ 36%  (>30% → -2% rate)');
  console.log('  dispute_rate      = 0   (→ -1% rate)');
  console.log('  baseline 12% − 5% = 7% monthly rate (floor: 6%)');
  console.log('  max_loan          = ₦170,000  (50% of ₦340k total volume)');
}

seed().catch((err) => {
  console.error('\nSeed failed:', err);
  process.exit(1);
});
