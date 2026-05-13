import { supabase } from '@/lib/supabase';
import { initiateTransaction } from '@/lib/squad';
import { generatePaymentRef } from '@/lib/utils';

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: jobId } = await params;

  const { data: job } = await supabase
    .from('jobs')
    .select('id, amount_kobo, status, customer_id')
    .eq('id', jobId)
    .maybeSingle();

  if (!job) {
    return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
  }
  if (job.status !== 'pending_payment') {
    return Response.json(
      { success: false, error: `Job is already '${job.status}'` },
      { status: 400 }
    );
  }

  const { data: customer } = await supabase
    .from('users')
    .select('phone')
    .eq('id', job.customer_id)
    .maybeSingle();

  const email = `${customer?.phone ?? 'customer'}@toolbelt.ng`;
  const transactionRef = generatePaymentRef(jobId);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

  // Register the transaction with Squad so verification works after payment.
  // Without this call, Squad's servers have no record of the transaction_ref and
  // the checkout modal hangs on "Verifying transaction…" indefinitely.
  try {
    await initiateTransaction({
      amount: job.amount_kobo,
      email,
      initiate_type: 'inline',
      transaction_ref: transactionRef,
      callback_url: `${appUrl}/customer/pay/${jobId}`,
    });
    console.log('[initiate-payment] Transaction registered with Squad:', transactionRef);
  } catch (err) {
    // Log and continue — the widget may still work in some sandbox configurations,
    // and we don't want to block the customer from attempting payment.
    console.error('[initiate-payment] Squad initiate failed:', err);
  }

  return Response.json({
    success: true,
    transaction_ref: transactionRef,
    amount_kobo: job.amount_kobo,
    email,
    public_key: process.env.NEXT_PUBLIC_SQUAD_PUBLIC_KEY ?? '',
  });
}
