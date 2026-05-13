/**
 * End-to-end API test — run against a live dev server.
 * Usage: npx tsx scripts/test-api.ts
 *
 * Requires: npm run dev running on localhost:3000
 */

const BASE = 'http://localhost:3000';
const run = Date.now();
const phone = `0801${run.toString().slice(-7)}`;

let workerId = '';
let virtualAccountNumber = '';
let jobId = '';
let customerId = '';

async function post(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

async function get(path: string) {
  const res = await fetch(`${BASE}${path}`);
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

type CheckFn = () => Promise<{ ok: boolean; data: unknown }>;

async function step(label: string, check: CheckFn): Promise<boolean> {
  try {
    const { ok, data } = await check();
    if (ok) {
      console.log(`  ✓  ${label}`);
    } else {
      console.log(`  ✗  ${label}`);
      console.log('     ', JSON.stringify(data, null, 2).replace(/\n/g, '\n      '));
    }
    return ok;
  } catch (err) {
    console.log(`  ✗  ${label}`);
    console.log('     Error:', err);
    return false;
  }
}

async function main() {
  console.log(`\nToolbelt API test  ${new Date().toISOString()}`);
  console.log(`Test phone: ${phone}\n`);

  // 1. Health
  await step('GET /api/health — supabase + squad reachable', async () => {
    const { ok, data } = await get('/api/health');
    const d = data as { supabase: string; squad: { connected: boolean }; status: string };
    const healthy = d.supabase === 'connected' && d.squad?.connected === true;
    if (!healthy) console.log('     health:', JSON.stringify(d));
    return { ok: healthy, data };
  });

  // 2. Worker signup (creates user + worker rows + calls Squad VA API)
  await step('POST /api/worker/signup — DB rows created + Squad VA attempted', async () => {
    const { ok, status, data } = await post('/api/worker/signup', {
      phone,
      name: 'Tunde Tester',
      trade: 'plumber',
      bvn: '22343211654',
      dob: '1990-07-19',
      gender: 'male',
      address: '22 Herbert Macaulay Way, Yaba, Lagos',
    });
    const d = data as {
      user_id?: string;
      virtual_account_number?: string | null;
      code?: string;
      squad_error?: string;
    };

    // Extract IDs whether Squad succeeded or not
    if (d.user_id) workerId = d.user_id;
    if (d.virtual_account_number) virtualAccountNumber = d.virtual_account_number;

    if (ok) {
      console.log(`       worker_id: ${workerId}`);
      console.log(`       virtual_account_number: ${virtualAccountNumber}`);
      return { ok: true, data };
    }

    // Partial success: user+worker rows created but Squad VA failed
    if (status === 502 && d.code === 'SQUAD_ERROR') {
      console.log(`       worker_id: ${workerId} (DB rows created)`);
      console.log(`       Squad VA failed: ${d.squad_error ?? 'see server logs'}`);
      console.log(`       Tip: set SQUAD_BENEFICIARY_ACCOUNT in .env.local`);
      return { ok: false, data };
    }

    return { ok, data };
  });

  if (!workerId) {
    console.log('\n  Cannot continue without worker_id.\n');
    process.exit(1);
  }

  // 3. Create job
  const jobOk = await step('POST /api/jobs/create — job created with amount ₦80', async () => {
    const { ok, data } = await post('/api/jobs/create', {
      worker_id: workerId,
      description: 'Fix burst pipe under kitchen sink',
      address: '5 Bode Thomas Street, Surulere, Lagos',
      amount_kobo: 8000,
      customer_phone: '09011223344',
      customer_name: 'Kemi Adeyemi',
    });
    if (ok) {
      const d = data as { job_id: string; customer_id: string };
      jobId = d.job_id;
      customerId = d.customer_id;
      console.log(`       job_id: ${jobId}`);
    }
    return { ok, data };
  });

  if (!jobId) {
    console.log('\n  Cannot continue without job_id.\n');
    process.exit(1);
  }

  // 4. Simulate payment via Squad sandbox (informational — webhook won't reach localhost)
  if (virtualAccountNumber) {
    await step('POST /api/squad/simulate — Squad sandbox payment triggered', async () => {
      const { ok, data } = await post('/api/squad/simulate', {
        virtual_account_number: virtualAccountNumber,
        amount: 80,
      });
      return { ok, data };
    });
  } else {
    console.log('  -  POST /api/squad/simulate — skipped (no virtual account number)');
  }

  // 5. Replay webhook directly so the job flips to escrow_held locally
  await step('POST /api/webhooks/squad — job status → escrow_held', async () => {
    const txRef = `TEST_${run}`;
    const { data } = await post('/api/webhooks/squad', {
      transaction_reference: txRef,
      virtual_account_number: virtualAccountNumber || 'TEST_VA_NUMBER',
      principal_amount: '80',
      settled_amount: '79.5',
      fee_charged: '0.5',
      transaction_date: new Date().toISOString(),
      customer_identifier: `TOOLBELT_${workerId.slice(0, 8)}`,
      transaction_indicator: 'C',
      remarks: 'Test payment',
      currency: 'NGN',
      channel: 'virtual_account',
      sender_name: 'Kemi Adeyemi',
      version: '1.0',
    });
    // Webhook always responds 200; success = response_code: 200
    const d = data as { response_code: number };
    return { ok: d.response_code === 200, data };
  });

  // 6. Worker marks job complete
  await step('POST /api/jobs/:id/complete — status → awaiting_confirmation', async () => {
    const { ok, data } = await post(`/api/jobs/${jobId}/complete`, {
      worker_id: workerId,
    });
    return { ok, data };
  });

  // 7. Customer confirms + escrow releases to wallet (no payout account configured)
  await step('POST /api/jobs/:id/confirm — escrow released to wallet (rating: 5)', async () => {
    const { ok, data } = await post(`/api/jobs/${jobId}/confirm`, {
      customer_id: customerId,
      rating: 5,
      comment: 'Excellent work, very fast!',
    });
    if (ok) {
      const d = data as { released_to: string; amount_display: string };
      console.log(`       released_to: ${d.released_to}  amount: ${d.amount_display}`);
    }
    return { ok, data };
  });

  // 8. Credit profile (1 job → ineligible, but pipeline must not crash)
  await step('GET /api/credit/profile — scoring pipeline runs (ineligible expected)', async () => {
    const { ok, data } = await get(`/api/credit/profile?worker_id=${workerId}`);
    const d = data as { success: boolean; credit_offer?: { eligible: boolean } };
    if (ok) {
      console.log(`       eligible: ${d.credit_offer?.eligible ?? '?'}`);
    }
    return { ok: ok && d.success === true, data };
  });

  console.log('\n  Done.\n');
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
