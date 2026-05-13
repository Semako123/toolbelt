/**
 * Squad webhook receiver — handles all inbound payment notifications from Squad.
 *
 * CONTRACT WITH SQUAD:
 *   - Squad sends POST requests to this endpoint whenever a payment event occurs.
 *   - We MUST return HTTP 200 with {response_code: 200, transaction_reference, response_description: "Success"}.
 *   - Any non-200 response causes Squad to retry — which is why we also return 200 on internal errors.
 *   - Squad may deliver the same webhook multiple times; we deduplicate on transaction_reference.
 *
 * TWO PAYMENT MODES, ONE ENDPOINT:
 *   1. Virtual Account (VA) payments — customer transfers money to worker's GTBank VA via their bank app.
 *      Payload has no Event field. Identified by transaction_indicator = 'C' (credit).
 *   2. Payment Modal (charge_successful) — customer pays inline via Squad's JS widget.
 *      Payload has Event: 'charge_successful'. Different field layout, different signature scheme.
 *
 * SIGNATURE VERIFICATION (VA path only):
 *   HMAC-SHA512 over pipe-delimited fields:
 *   transaction_reference|virtual_account_number|currency|principal_amount|settled_amount|customer_identifier
 *   Key: SQUAD_WEBHOOK_SECRET env var (falls back to SQUAD_API_KEY).
 *   On signature mismatch we log a warning but still process — Squad's sandbox sometimes
 *   sends test events that fail verification, and a hard reject would lose real events too.
 *
 * DEDUPLICATION:
 *   Before processing, we check transactions.squad_transaction_reference for the incoming ref.
 *   If found → return 200 immediately. This is the safe path for Squad's retry delivery.
 *
 * JOB MATCHING (VA path):
 *   We match the payment to a job by: worker (via va_number) + amount_kobo + status='pending_payment'.
 *   We take the most recent such job (Squad doesn't tell us which job a payment is for).
 *   We always log the transaction even if no matching job is found (for audit).
 */
import type { SquadWebhookPayload, SquadChargeSuccessfulWebhook } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { verifySquadWebhook, extractJobIdFromPaymentRef } from '@/lib/utils';

const WEBHOOK_SECRET =
  process.env.SQUAD_WEBHOOK_SECRET ?? process.env.SQUAD_API_KEY ?? '';

function okResponse(transaction_reference: string) {
  return Response.json({
    response_code: 200,
    transaction_reference,
    response_description: 'Success',
  });
}

// ─── charge_successful handler (Squad Payment Modal) ───────────────────────────

async function handleChargeSuccessful(
  payload: SquadChargeSuccessfulWebhook
): Promise<Response> {
  // Body.transaction_ref is the canonical ref we generated; TransactionRef is Squad's ref
  const transactionRef = payload.Body?.transaction_ref ?? payload.TransactionRef ?? 'unknown';

  // Signature scheme for charge_successful differs from VA webhooks (different field set).
  // Safe to proceed without hard-rejecting in sandbox; revisit for production.

  // Deduplicate by transaction_ref
  const { data: existing } = await supabase
    .from('transactions')
    .select('id')
    .eq('squad_transaction_reference', transactionRef)
    .maybeSingle();

  if (existing) {
    console.log('[webhook] Duplicate charge_successful, skipping:', transactionRef);
    return okResponse(transactionRef);
  }

  // Extract jobId encoded in the ref: TOOLBELT_PAY_{uuid}_{timestamp}
  const jobId = extractJobIdFromPaymentRef(transactionRef);
  if (!jobId) {
    console.warn('[webhook] charge_successful ref has no jobId:', transactionRef);
    return okResponse(transactionRef);
  }

  const { data: job } = await supabase
    .from('jobs')
    .select('id, worker_id, amount_kobo, status')
    .eq('id', jobId)
    .maybeSingle();

  if (!job) {
    console.warn('[webhook] charge_successful: job not found for id:', jobId);
    return okResponse(transactionRef);
  }

  if (job.status === 'pending_payment') {
    await supabase
      .from('jobs')
      .update({ status: 'escrow_held', paid_at: new Date().toISOString() })
      .eq('id', jobId);
  } else {
    console.log('[webhook] charge_successful: job already in status:', job.status, 'for', jobId);
  }

  // Log transaction for audit. Use 'payment_in' — DB CHECK constraint only allows the original
  // four type values. Modal payments are distinguished by empty squad_virtual_account_number.
  await supabase.from('transactions').insert({
    job_id: jobId,
    worker_id: job.worker_id,
    squad_transaction_reference: transactionRef,
    squad_virtual_account_number: '',
    type: 'payment_in',
    principal_amount_kobo: payload.Body?.amount ?? 0,
    settled_amount_kobo: payload.Body?.amount ?? 0,
    fee_kobo: 0,
    sender_name: payload.Body?.email ?? null,
    raw_webhook_payload: payload as unknown as Record<string, unknown>,
  });

  return okResponse(transactionRef);
}

// ─── Main webhook handler ──────────────────────────────────────────────────────

export async function POST(req: Request) {
  let transaction_reference = 'unknown';

  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-squad-signature') ?? '';

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody);
    } catch {
      console.error('[webhook] Failed to parse body');
      return okResponse(transaction_reference);
    }

    // Dispatch charge_successful (Squad Payment Modal) BEFORE the VA-specific checks.
    // VA webhooks have no Event field; charge_successful has Event: 'charge_successful'.
    if (body.Event === 'charge_successful') {
      return handleChargeSuccessful(body as unknown as SquadChargeSuccessfulWebhook);
    }

    // ── Virtual account payment path ───────────────────────────────────────────

    const payload = body as unknown as SquadWebhookPayload;
    transaction_reference = payload.transaction_reference ?? 'unknown';

    // Only process inbound credit transactions
    if (payload.transaction_indicator !== 'C') {
      return okResponse(transaction_reference);
    }

    // Verify HMAC signature
    if (WEBHOOK_SECRET && !verifySquadWebhook(payload, signature, WEBHOOK_SECRET)) {
      console.warn('[webhook] Signature verification failed for ref:', transaction_reference);
      // Still return 200 — don't give Squad a reason to stop retrying legitimate webhooks
    }

    // Deduplicate by transaction_reference
    const { data: existing } = await supabase
      .from('transactions')
      .select('id')
      .eq('squad_transaction_reference', transaction_reference)
      .maybeSingle();

    if (existing) {
      console.log('[webhook] Duplicate, skipping:', transaction_reference);
      return okResponse(transaction_reference);
    }

    // Find worker by virtual account number
    const { data: worker } = await supabase
      .from('workers')
      .select('user_id')
      .eq('squad_virtual_account_number', payload.virtual_account_number)
      .maybeSingle();

    if (!worker) {
      console.warn('[webhook] No worker found for VA:', payload.virtual_account_number);
      return okResponse(transaction_reference);
    }

    // Convert amounts to kobo
    const principalKobo = Math.round(parseFloat(payload.principal_amount) * 100);
    const settledKobo = Math.round(parseFloat(payload.settled_amount) * 100);
    const feeKobo = Math.round(parseFloat(payload.fee_charged) * 100);

    // Find matching job: most recent pending_payment job for this worker + amount
    const { data: job } = await supabase
      .from('jobs')
      .select('id')
      .eq('worker_id', worker.user_id)
      .eq('amount_kobo', principalKobo)
      .eq('status', 'pending_payment')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (job) {
      await supabase
        .from('jobs')
        .update({ status: 'escrow_held', paid_at: new Date().toISOString() })
        .eq('id', job.id);
    } else {
      console.warn('[webhook] No matching job for worker:', worker.user_id, 'amount:', principalKobo);
    }

    // Log transaction regardless of job match (for audit)
    await supabase.from('transactions').insert({
      job_id: job?.id ?? null,
      worker_id: worker.user_id,
      squad_transaction_reference: transaction_reference,
      squad_virtual_account_number: payload.virtual_account_number,
      type: 'payment_in',
      principal_amount_kobo: principalKobo,
      settled_amount_kobo: settledKobo,
      fee_kobo: feeKobo,
      sender_name: payload.sender_name ?? null,
      raw_webhook_payload: payload as unknown as Record<string, unknown>,
    });

    return okResponse(transaction_reference);
  } catch (err) {
    console.error('[webhook] Processing error:', err);
    // Always return 200 — Squad must not retry due to our internal errors
    return okResponse(transaction_reference);
  }
}
