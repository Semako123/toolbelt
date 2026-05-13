/**
 * Endpoint integration tests — run against the local dev server.
 * Usage: npx tsx --env-file=.env.local scripts/test-endpoints.ts
 */

import { createClient } from '@supabase/supabase-js';

const BASE = 'http://localhost:3000';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
);

let passed = 0;
let failed = 0;

function ok(label: string, detail?: unknown) {
  passed++;
  console.log(`  ✓ ${label}`, detail !== undefined ? JSON.stringify(detail) : '');
}

function fail(label: string, detail?: unknown) {
  failed++;
  console.error(`  ✗ ${label}`, detail !== undefined ? JSON.stringify(detail) : '');
}

async function post(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function get(path: string) {
  const res = await fetch(`${BASE}${path}`);
  return { status: res.status, body: await res.json() };
}

// ── helpers ──────────────────────────────────────────────────────────────────

async function getSeedIds() {
  const { data: tunde } = await supabase
    .from('users').select('id').eq('phone', '08011110001').maybeSingle();
  const { data: ade } = await supabase
    .from('users').select('id').eq('phone', '08011110002').maybeSingle();
  const { data: kemi } = await supabase
    .from('users').select('id').eq('phone', '08011110010').maybeSingle();

  return { tundeId: tunde?.id, adeId: ade?.id, kemiId: kemi?.id };
}

async function getWorkerVA(workerId: string) {
  const { data } = await supabase
    .from('workers')
    .select('squad_virtual_account_number')
    .eq('user_id', workerId)
    .single();
  return data?.squad_virtual_account_number as string | undefined;
}

async function createEscrowJob(workerId: string, customerId: string, amountKobo: number) {
  const { data, error } = await supabase
    .from('jobs')
    .insert({
      worker_id: workerId,
      customer_id: customerId,
      description: 'Test job for endpoint testing',
      address: 'Lagos',
      amount_kobo: amountKobo,
      status: 'escrow_held',
      paid_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (error) throw new Error(`Failed to create test job: ${error.message}`);
  return data.id as string;
}

async function cleanup(jobId: string) {
  await supabase.from('transactions').delete().eq('job_id', jobId);
  await supabase.from('jobs').delete().eq('id', jobId);
}

async function cleanupUser(phone: string) {
  const { data: user } = await supabase.from('users').select('id').eq('phone', phone).maybeSingle();
  if (user) {
    await supabase.from('workers').delete().eq('user_id', user.id);
    await supabase.from('users').delete().eq('id', user.id);
  }
}

// ── test suites ───────────────────────────────────────────────────────────────

async function testHealth() {
  console.log('\n[GET /api/health]');
  const r = await get('/api/health');
  r.body.status === 'ok'
    ? ok('status ok, supabase connected, squad connected')
    : fail('degraded', r.body);
}

async function testCreditProfile(adeId: string | undefined) {
  console.log('\n[GET /api/credit/profile]');

  // Missing param
  let r = await get('/api/credit/profile');
  r.status === 400 ? ok('missing worker_id → 400') : fail('expected 400', r);

  // Invalid UUID
  r = await get('/api/credit/profile?worker_id=not-a-uuid');
  r.status === 400 ? ok('invalid UUID → 400') : fail('expected 400', r);

  // Non-existent UUID
  r = await get('/api/credit/profile?worker_id=00000000-0000-0000-0000-000000000000');
  r.status === 404 ? ok('unknown worker → 404') : fail('expected 404', r);

  if (!adeId) { fail('Ade not seeded — skipping credit profile happy path'); return; }

  r = await get(`/api/credit/profile?worker_id=${adeId}`);
  if (r.status === 200 && r.body.success && r.body.credit_offer?.eligible) {
    ok('Ade eligible', {
      max_loan: r.body.credit_offer.max_loan_display,
      rate: r.body.credit_offer.monthly_rate_percent + '%',
      jobs: r.body.features.jobs_completed,
    });
  } else {
    fail('Ade credit profile', r.body);
  }
}

async function testWorkerSignup() {
  console.log('\n[POST /api/worker/signup]');
  const testPhone = '08099999988';
  await cleanupUser(testPhone);

  // Validation error
  let r = await post('/api/worker/signup', { phone: 'bad', name: 'X' });
  r.status === 400 ? ok('bad input → 400') : fail('expected 400', r);

  // Happy path
  r = await post('/api/worker/signup', {
    phone: testPhone,
    name: 'Test Worker',
    trade: 'plumber',
    bvn: '12345678901',
    dob: '1990-06-15',
    gender: 'male',
    address: '1 Test Street, Lagos',
  });

  if (r.status === 201 && r.body.success) {
    ok('signup created', { user_id: r.body.user_id, va: r.body.virtual_account_number ?? 'pending' });
  } else if (r.status === 502 && r.body.code === 'SQUAD_ERROR') {
    ok('signup DB ok, Squad failed (expected in sandbox)', { user_id: r.body.user_id });
  } else {
    fail('signup failed', r.body);
  }

  // Duplicate phone
  r = await post('/api/worker/signup', {
    phone: testPhone,
    name: 'Duplicate',
    trade: 'electrician',
    bvn: '12345678901',
    dob: '1990-06-15',
    gender: 'female',
    address: '2 Test Street, Lagos',
  });
  r.status === 409 ? ok('duplicate phone → 409') : fail('expected 409', r);

  await cleanupUser(testPhone);
}

async function testJobsCreate(tundeId: string | undefined, kemiId: string | undefined) {
  console.log('\n[POST /api/jobs/create]');

  if (!tundeId) { fail('Tunde not seeded — skipping'); return; }

  // Validation error
  let r = await post('/api/jobs/create', { worker_id: 'not-uuid' });
  r.status === 400 ? ok('bad input → 400') : fail('expected 400', r);

  // Non-existent worker
  r = await post('/api/jobs/create', {
    worker_id: '00000000-0000-0000-0000-000000000000',
    description: 'Fix pipe',
    amount_kobo: 500000,
    customer_phone: '08099999911',
    customer_name: 'Test Customer',
  });
  r.status === 400 ? ok('unknown worker → 400') : fail('expected 400', r);

  // Happy path with Tunde (has VA 0000000001)
  r = await post('/api/jobs/create', {
    worker_id: tundeId,
    description: 'Fix leaking pipe under sink',
    address: 'Yaba, Lagos',
    amount_kobo: 800000,
    customer_phone: '08099999922',
    customer_name: 'Test Booker',
  });

  if (r.status === 201 && r.body.success) {
    ok('job created', {
      job_id: r.body.job_id,
      va: r.body.worker_virtual_account_number,
      amount: r.body.amount_display,
    });
    // Clean up test job
    await supabase.from('jobs').delete().eq('id', r.body.job_id);
  } else {
    fail('job create failed', r.body);
  }
}

async function testJobComplete(tundeId: string | undefined, kemiId: string | undefined) {
  console.log('\n[POST /api/jobs/[id]/complete]');

  if (!tundeId || !kemiId) { fail('Seed data missing — skipping'); return; }

  const jobId = await createEscrowJob(tundeId, kemiId, 500000);

  // Auth check — wrong worker
  let r = await post(`/api/jobs/${jobId}/complete`, {
    worker_id: '00000000-0000-0000-0000-000000000000',
  });
  r.status === 403 ? ok('wrong worker → 403') : fail('expected 403', r);

  // Happy path
  r = await post(`/api/jobs/${jobId}/complete`, { worker_id: tundeId });
  if (r.status === 200 && r.body.status === 'awaiting_confirmation') {
    ok('job marked awaiting_confirmation');
  } else {
    fail('complete failed', r.body);
  }

  // Idempotency — can't complete twice
  r = await post(`/api/jobs/${jobId}/complete`, { worker_id: tundeId });
  r.status === 400 ? ok('double-complete → 400') : fail('expected 400 on double-complete', r);

  await cleanup(jobId);
}

async function testJobConfirm(tundeId: string | undefined, kemiId: string | undefined) {
  console.log('\n[POST /api/jobs/[id]/confirm]');

  if (!tundeId || !kemiId) { fail('Seed data missing — skipping'); return; }

  // Create a job already in awaiting_confirmation state
  const { data, error } = await supabase
    .from('jobs')
    .insert({
      worker_id: tundeId,
      customer_id: kemiId,
      description: 'Confirm test job',
      address: 'Lagos',
      amount_kobo: 500000,
      status: 'awaiting_confirmation',
      paid_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (error || !data) { fail('Could not create test job', error); return; }
  const jobId = data.id;

  // Auth check
  let r = await post(`/api/jobs/${jobId}/confirm`, {
    customer_id: '00000000-0000-0000-0000-000000000000',
    rating: 5,
  });
  r.status === 403 ? ok('wrong customer → 403') : fail('expected 403', r);

  // Happy path (wallet fallback expected — no payout account set)
  r = await post(`/api/jobs/${jobId}/confirm`, {
    customer_id: kemiId,
    rating: 5,
    comment: 'Great work!',
  });

  if (r.status === 200 && r.body.success && r.body.status === 'completed') {
    ok('job confirmed', {
      released_to: r.body.released_to,
      amount: r.body.amount_display,
    });
  } else {
    fail('confirm failed', r.body);
  }

  // Double-confirm should fail
  r = await post(`/api/jobs/${jobId}/confirm`, {
    customer_id: kemiId,
    rating: 4,
  });
  r.status === 400 ? ok('double-confirm → 400') : fail('expected 400', r);

  await cleanup(jobId);
}

async function testSquadSimulate(tundeId: string | undefined) {
  console.log('\n[POST /api/squad/simulate]');

  // Validation
  let r = await post('/api/squad/simulate', { amount: 'bad' });
  r.status === 400 ? ok('bad input → 400') : fail('expected 400', r);

  if (!tundeId) { fail('Tunde not seeded — skipping happy path'); return; }

  const va = await getWorkerVA(tundeId);
  if (!va) { fail("Tunde has no VA number"); return; }

  r = await post('/api/squad/simulate', {
    virtual_account_number: va,
    amount: 80, // ₦80 test payment
  });

  if (r.status === 200 && r.body.success) {
    ok('simulation fired', { va, amount: 80 });
  } else if (r.status === 502) {
    // Seed VA numbers are fake (0000000001) — Squad sandbox may reject them
    ok('simulation returned 502 (fake VA rejected by Squad sandbox — expected)', r.body.details?.slice(0, 60));
  } else {
    fail('simulate unexpected response', r.body);
  }
}

async function testWebhook(tundeId: string | undefined, kemiId: string | undefined) {
  console.log('\n[POST /api/webhooks/squad]');

  // Non-credit webhook (transaction_indicator != 'C') should be silently accepted
  let r = await post('/api/webhooks/squad', {
    transaction_indicator: 'D',
    transaction_reference: 'TEST_DEBIT_001',
    virtual_account_number: '0000000001',
    principal_amount: '100.00',
    settled_amount: '100.00',
    fee_charged: '0.00',
  });
  r.status === 200 ? ok('non-credit webhook → 200 (ignored)') : fail('expected 200', r);

  if (!tundeId || !kemiId) { fail('Seed data missing — skipping full webhook test'); return; }

  // Create a pending_payment job to match
  const { data: job } = await supabase
    .from('jobs')
    .insert({
      worker_id: tundeId,
      customer_id: kemiId,
      description: 'Webhook test job',
      amount_kobo: 300000, // ₦3,000
      status: 'pending_payment',
    })
    .select('id')
    .single();

  if (!job) { fail('Could not create pending_payment job'); return; }

  const ref = `TEST_WEBHOOK_${Date.now()}`;

  r = await post('/api/webhooks/squad', {
    transaction_indicator: 'C',
    transaction_reference: ref,
    virtual_account_number: '0000000001', // Tunde's seeded VA
    principal_amount: '3000.00',
    settled_amount: '2997.50',
    fee_charged: '2.50',
    sender_name: 'Test Sender',
    customer_identifier: 'TOOLBELT_seed0001',
    currency: 'NGN',
  });

  if (r.status === 200 && r.body.response_code === 200) {
    // Check job was flipped to escrow_held
    const { data: updatedJob } = await supabase
      .from('jobs').select('status').eq('id', job.id).single();
    if (updatedJob?.status === 'escrow_held') {
      ok('webhook processed → job flipped to escrow_held');
    } else {
      fail('webhook fired but job status not updated', updatedJob);
    }
  } else {
    fail('webhook returned unexpected response', r.body);
  }

  // Dedup: send same ref again
  r = await post('/api/webhooks/squad', {
    transaction_indicator: 'C',
    transaction_reference: ref,
    virtual_account_number: '0000000001',
    principal_amount: '3000.00',
    settled_amount: '2997.50',
    fee_charged: '2.50',
    currency: 'NGN',
  });
  r.status === 200 ? ok('duplicate webhook → 200 (deduped)') : fail('expected 200', r);

  await cleanup(job.id);
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('=== Toolbelt API Endpoint Tests ===');
  console.log(`Target: ${BASE}\n`);

  const { tundeId, adeId, kemiId } = await getSeedIds();
  console.log('Seed IDs:', { tundeId, adeId, kemiId });

  if (!tundeId || !adeId || !kemiId) {
    console.warn('\nWARNING: seed data missing. Run `npm run seed` first for full coverage.\n');
  }

  await testHealth();
  await testCreditProfile(adeId);
  await testWorkerSignup();
  await testJobsCreate(tundeId, kemiId);
  await testJobComplete(tundeId, kemiId);
  await testJobConfirm(tundeId, kemiId);
  await testSquadSimulate(tundeId);
  await testWebhook(tundeId, kemiId);

  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
