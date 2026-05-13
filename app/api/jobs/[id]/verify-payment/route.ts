import { supabase } from '@/lib/supabase';
import { verifyTransaction } from '@/lib/squad';

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: jobId } = await params;
  const { transaction_ref } = (await req.json()) as { transaction_ref?: string };

  if (!transaction_ref) {
    return Response.json({ success: false, error: 'transaction_ref required' }, { status: 400 });
  }

  // Deduplicate — webhook may have already processed this ref
  const { data: existing } = await supabase
    .from('transactions')
    .select('id')
    .eq('squad_transaction_reference', transaction_ref)
    .maybeSingle();

  if (existing) {
    console.log('[verify-payment] Already processed:', transaction_ref);
    return Response.json({ success: true });
  }

  // Verify with Squad (GET from our server to Squad — works on localhost)
  let verified;
  try {
    verified = await verifyTransaction(transaction_ref);
  } catch (err) {
    console.error('[verify-payment] Squad verify failed:', err);
    return Response.json({ success: false, error: 'Could not verify payment with Squad' }, { status: 502 });
  }

  console.log('[verify-payment] Squad verify response:', verified.data?.transaction_status, transaction_ref);

  if (verified.data?.transaction_status !== 'success') {
    return Response.json(
      { success: false, error: `Payment not confirmed (status: ${verified.data?.transaction_status})` },
      { status: 400 }
    );
  }

  const { data: job } = await supabase
    .from('jobs')
    .select('id, worker_id, status')
    .eq('id', jobId)
    .maybeSingle();

  if (!job) {
    return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
  }

  if (job.status === 'pending_payment') {
    await supabase
      .from('jobs')
      .update({ status: 'escrow_held', paid_at: new Date().toISOString() })
      .eq('id', jobId);
  }

  await supabase.from('transactions').insert({
    job_id: jobId,
    worker_id: job.worker_id,
    squad_transaction_reference: transaction_ref,
    squad_virtual_account_number: '',
    type: 'payment_in',
    principal_amount_kobo: verified.data.amount,
    settled_amount_kobo: verified.data.amount,
    fee_kobo: 0,
    sender_name: verified.data.email ?? null,
    raw_webhook_payload: verified.data as unknown as Record<string, unknown>,
  });

  return Response.json({ success: true });
}
