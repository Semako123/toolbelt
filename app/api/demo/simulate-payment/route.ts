import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { simulatePayment } from '@/lib/squad';

const Schema = z.object({
  job_id: z.string().uuid(),
});

export async function POST(req: Request) {
  if (process.env.NODE_ENV === 'production' && process.env.DEMO_MODE !== 'true') {
    return Response.json(
      { success: false, error: 'Simulation not available in production' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = Schema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { job_id } = parsed.data;

    const { data: job, error: jobError } = await supabase
      .from('jobs')
      .select('amount_kobo, worker_id, status')
      .eq('id', job_id)
      .single();

    if (jobError || !job) {
      return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
    }

    if (job.status !== 'pending_payment') {
      return Response.json(
        { success: false, error: `Job is already '${job.status}' — payment cannot be simulated` },
        { status: 400 }
      );
    }

    const { data: worker, error: workerError } = await supabase
      .from('workers')
      .select('squad_virtual_account_number')
      .eq('user_id', job.worker_id)
      .single();

    if (workerError || !worker?.squad_virtual_account_number) {
      return Response.json(
        { success: false, error: 'Worker does not have a virtual account' },
        { status: 400 }
      );
    }

    const amountNaira = String(Math.floor(job.amount_kobo / 100));

    // Tell Squad to simulate the payment (fires webhook to configured URL).
    // We don't rely on that webhook arriving — Squad can't reach localhost —
    // so we also flip the job directly below.
    let squadRes;
    try {
      squadRes = await simulatePayment({
        virtual_account_number: worker.squad_virtual_account_number,
        amount: amountNaira,
      });
      console.log('[demo/simulate-payment] Squad simulate succeeded for job:', job_id);
    } catch (squadErr) {
      console.warn('[demo/simulate-payment] Squad simulate call failed, flipping job directly:', squadErr);
      // Continue — we'll still flip the job so the demo works
    }

    // Directly flip the job to escrow_held.
    // This is safe: the webhook handler deduplicates by transaction_reference,
    // so if Squad's webhook does arrive it won't double-credit.
    const { error: updateErr } = await supabase
      .from('jobs')
      .update({ status: 'escrow_held', paid_at: new Date().toISOString() })
      .eq('id', job_id)
      .eq('status', 'pending_payment'); // no-op if already flipped by webhook

    if (updateErr) {
      console.error('[demo/simulate-payment] Failed to flip job status:', updateErr.message);
      return Response.json({ success: false, error: 'Failed to update job status' }, { status: 500 });
    }

    console.log('[demo/simulate-payment] Job', job_id, '→ escrow_held');

    return Response.json({
      success: true,
      message: 'Payment simulated. Job is now in escrow.',
      squad_response: squadRes ?? null,
    });
  } catch (err) {
    console.error('[demo/simulate-payment] Error:', err);
    return Response.json(
      { success: false, error: 'Simulation failed', details: String(err) },
      { status: 502 }
    );
  }
}
