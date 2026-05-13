import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { lookupAccount, fundTransfer, requeryTransfer } from '@/lib/squad';
import { formatNaira, generateTransferReference } from '@/lib/utils';
import { recalculateTrustScore, getAITrustMultiplier } from '@/lib/credit';

const ConfirmSchema = z.object({
  customer_id: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: jobId } = await params;
    console.log(`[PAYOUT] confirm started — job: ${jobId}`);

    const body = await req.json();
    const parsed = ConfirmSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { customer_id, rating, comment } = parsed.data;
    console.log(`[PAYOUT] customer: ${customer_id} | rating: ${rating}/5`);

    // Fetch job
    const { data: job } = await supabase
      .from('jobs')
      .select('*')
      .eq('id', jobId)
      .maybeSingle();

    if (!job) {
      return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
    }

    if (job.customer_id !== customer_id) {
      return Response.json({ success: false, error: 'Not authorised for this job' }, { status: 403 });
    }

    if (job.status !== 'awaiting_confirmation') {
      console.log(`[PAYOUT] job ${jobId} not awaiting confirmation — current status: ${job.status}`);
      return Response.json(
        { success: false, error: `Job must be awaiting confirmation, current status: ${job.status}` },
        { status: 400 }
      );
    }

    // Save rating immediately — before any payout attempt so it is never lost
    await supabase
      .from('jobs')
      .update({ customer_rating: rating, customer_comment: comment ?? null })
      .eq('id', jobId);
    console.log(`[PAYOUT] rating saved (${rating}/5)`);

    // Fetch worker (with user name for the receipt)
    const { data: workerRaw } = await supabase
      .from('workers')
      .select('*, users!inner(name)')
      .eq('user_id', job.worker_id)
      .single();

    type WorkerWithName = typeof workerRaw & { users: { name: string } };
    const worker = workerRaw as WorkerWithName | null;

    if (!worker) {
      console.error(`[PAYOUT] worker not found for job ${jobId} — cannot proceed`);
      return Response.json({ success: false, error: 'Worker not found' }, { status: 500 });
    }

    const workerName: string = worker.users?.name ?? 'Worker';
    // amount_kobo → naira (Squad transfer API takes naira as a string)
    const amountNaira = Math.floor(job.amount_kobo / 100).toString();
    console.log(`[PAYOUT] worker: ${workerName} | amount: ₦${amountNaira} (${job.amount_kobo} kobo)`);

    let releasedTo: 'bank' | 'wallet' = 'wallet';
    let nipReference: string | undefined;

    // ── Auto-payout path: only if worker has a verified payout account ────────
    if (worker.payout_bank_code && worker.payout_account_number) {
      console.log(
        `[PAYOUT] payout account on file: bank=${worker.payout_bank_code} ` +
          `acct=****${String(worker.payout_account_number).slice(-4)}`
      );

      try {
        // Step 1: Account lookup — Squad mandates this before every transfer
        console.log(`[PAYOUT] calling account lookup...`);
        const lookup = await lookupAccount({
          bank_code: worker.payout_bank_code,
          account_number: worker.payout_account_number,
        });
        console.log(
          `[PAYOUT] account lookup: success=${lookup.success} name="${lookup.data?.account_name ?? 'n/a'}"`
        );

        if (!lookup.success || !lookup.data?.account_name) {
          console.warn(`[PAYOUT] account lookup failed — falling back to wallet`);
        } else {
          // Step 2: Build a unique transaction reference.
          // Must start with SQUAD_MERCHANT_ID. Never reuse, even on retry.
          const ref = generateTransferReference(jobId);
          console.log(`[PAYOUT] initiating fund transfer — ref: ${ref} amount: ₦${amountNaira}`);

          let transfer: Awaited<ReturnType<typeof fundTransfer>> | null = null;

          try {
            transfer = await fundTransfer({
              remark: `Toolbelt payout for job ${jobId.slice(0, 8)}`,
              bank_code: worker.payout_bank_code,
              currency_id: 'NGN',
              amount: amountNaira,
              account_number: worker.payout_account_number,
              transaction_reference: ref,
              account_name: lookup.data.account_name,
            });
            console.log(
              `[PAYOUT] fund transfer response: status=${transfer.status} ` +
                `nip=${transfer.data?.nip_transaction_reference ?? 'absent'}`
            );
          } catch (transferErr) {
            // 424 / network error mid-call: re-query with the SAME ref before giving up.
            // IMPORTANT: do NOT call generateTransferReference again — that produces a
            // different reference and Squad cannot find the original transfer.
            console.warn(`[PAYOUT] fund transfer threw: ${String(transferErr)}`);
            console.log(`[PAYOUT] requerying with original ref: ${ref}`);
            try {
              transfer = await requeryTransfer({ transaction_reference: ref });
              console.log(
                `[PAYOUT] requery (post-throw): status=${transfer.status} ` +
                  `nip=${transfer.data?.nip_transaction_reference ?? 'absent'}`
              );
            } catch (reqErr) {
              console.error(`[PAYOUT] requery also failed: ${String(reqErr)} — falling back to wallet`);
              transfer = null;
            }
          }

          // Step 3: Validate success per Squad's best practice —
          // confirm nip_transaction_reference is present before treating as success.
          if (transfer?.status === 200 && transfer.data?.nip_transaction_reference) {
            releasedTo = 'bank';
            nipReference = transfer.data.nip_transaction_reference as string;
            console.log(`[PAYOUT] transfer SUCCESS — nip_reference: ${nipReference}`);

            await supabase.from('transactions').insert({
              job_id: jobId,
              worker_id: worker.user_id,
              squad_transaction_reference: ref,
              squad_virtual_account_number: worker.squad_virtual_account_number ?? '',
              type: 'payout',
              principal_amount_kobo: job.amount_kobo,
              settled_amount_kobo: job.amount_kobo,
              fee_kobo: 0,
            });
            console.log(`[PAYOUT] payout transaction logged`);
          } else {
            // nip absent — ambiguous. Re-query once more with the SAME original ref.
            console.warn(
              `[PAYOUT] nip absent after transfer/requery (status=${transfer?.status ?? 'null'}) — final requery`
            );
            try {
              const finalRequery = await requeryTransfer({ transaction_reference: ref });
              console.log(
                `[PAYOUT] final requery: status=${finalRequery.status} ` +
                  `nip=${finalRequery.data?.nip_transaction_reference ?? 'absent'}`
              );
              if (finalRequery.status === 200 && finalRequery.data?.nip_transaction_reference) {
                releasedTo = 'bank';
                nipReference = finalRequery.data.nip_transaction_reference as string;
                console.log(`[PAYOUT] confirmed via final requery — nip_reference: ${nipReference}`);
                await supabase.from('transactions').insert({
                  job_id: jobId,
                  worker_id: worker.user_id,
                  squad_transaction_reference: ref,
                  squad_virtual_account_number: worker.squad_virtual_account_number ?? '',
                  type: 'payout',
                  principal_amount_kobo: job.amount_kobo,
                  settled_amount_kobo: job.amount_kobo,
                  fee_kobo: 0,
                });
              } else {
                console.warn(`[PAYOUT] final requery inconclusive — falling back to wallet`);
              }
            } catch (finalReqErr) {
              console.error(`[PAYOUT] final requery threw: ${String(finalReqErr)} — falling back to wallet`);
            }
          }
        }
      } catch (payoutErr) {
        // Any unexpected Squad error — never let this block job completion
        console.error(`[PAYOUT] unexpected error in payout flow: ${String(payoutErr)} — falling back to wallet`);
      }
    } else {
      console.log(`[PAYOUT] no payout account on file — crediting wallet directly`);
    }

    // ── Wallet credit (primary if no payout account; fallback on any Squad failure) ──
    if (releasedTo === 'wallet') {
      // Re-read balance immediately before writing to avoid race condition
      const { data: latestWorker } = await supabase
        .from('workers')
        .select('wallet_balance_kobo')
        .eq('user_id', worker.user_id)
        .single();

      const newBalance = (latestWorker?.wallet_balance_kobo ?? 0) + job.amount_kobo;
      await supabase
        .from('workers')
        .update({ wallet_balance_kobo: newBalance })
        .eq('user_id', worker.user_id);
      console.log(`[PAYOUT] wallet credited — new balance: ${newBalance} kobo (₦${newBalance / 100})`);
    }

    // ── Mark job completed ────────────────────────────────────────────────────
    await supabase
      .from('jobs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', jobId);
    console.log(`[PAYOUT] job ${jobId} → completed | released_to: ${releasedTo}`);

    // ── Update worker aggregate stats ─────────────────────────────────────────
    const { data: freshStats } = await supabase
      .from('workers')
      .select('jobs_completed, total_earnings_kobo')
      .eq('user_id', worker.user_id)
      .single();

    const newJobsCompleted = (freshStats?.jobs_completed ?? 0) + 1;
    const newTotalEarnings = (freshStats?.total_earnings_kobo ?? 0) + job.amount_kobo;

    await supabase
      .from('workers')
      .update({ jobs_completed: newJobsCompleted, total_earnings_kobo: newTotalEarnings })
      .eq('user_id', worker.user_id);
    console.log(
      `[PAYOUT] worker stats — jobs_completed: ${newJobsCompleted} | ` +
        `total_earnings: ${newTotalEarnings} kobo`
    );

    // ── Recalculate trust score ───────────────────────────────────────────────
    const { data: ratedJobs } = await supabase
      .from('jobs')
      .select('customer_rating, customer_comment')
      .eq('worker_id', job.worker_id)
      .eq('status', 'completed')
      .not('customer_rating', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(10);

    const recentRatings = (ratedJobs ?? [])
      .map((j) => j.customer_rating as number)
      .filter(Boolean);

    const { data: allCompletedJobs } = await supabase
      .from('jobs')
      .select('customer_id')
      .eq('worker_id', job.worker_id)
      .eq('status', 'completed');

    const customerCounts = new Map<string, number>();
    (allCompletedJobs ?? []).forEach((j) => {
      customerCounts.set(j.customer_id, (customerCounts.get(j.customer_id) ?? 0) + 1);
    });
    const repeatCustomers = Array.from(customerCounts.values()).filter((c) => c > 1).length;
    const repeatRate = customerCounts.size > 0 ? repeatCustomers / customerCounts.size : 0;

    const newTrustScore = recalculateTrustScore(
      { jobs_completed: newJobsCompleted, repeat_customer_rate: repeatRate },
      recentRatings
    );

    // AI behavioural multiplier — runs in parallel with trust score recalc
    const { count: totalJobCount } = await supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('worker_id', job.worker_id);
    const { count: disputeCount } = await supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('worker_id', job.worker_id)
      .eq('status', 'disputed');
    const disputeRate = (totalJobCount ?? 0) > 0 ? (disputeCount ?? 0) / (totalJobCount ?? 1) : 0;

    const aiResult = await getAITrustMultiplier({
      jobs_completed: newJobsCompleted,
      recent_feedback: (ratedJobs ?? []).map((j) => ({
        rating: j.customer_rating as number,
        comment: j.customer_comment ?? null,
      })),
      repeat_customer_rate: repeatRate,
      dispute_rate: disputeRate,
    });

    const aiAdjustedScore = Math.min(5, Math.round(newTrustScore * aiResult.multiplier * 100) / 100);
    console.log(
      `[PAYOUT] trust score → ${aiAdjustedScore} (base=${Math.round(newTrustScore * 100) / 100}, ` +
        `AI ${aiResult.signal} ×${aiResult.multiplier}, ${recentRatings.length} ratings)`
    );

    const { error: trustUpdateError } = await supabase
      .from('workers')
      .update({ trust_score: aiAdjustedScore, ai_trust_multiplier: aiResult.multiplier })
      .eq('user_id', worker.user_id);

    if (trustUpdateError) {
      // ai_trust_multiplier column may not exist yet — retry without it
      console.warn('[PAYOUT] AI column absent, saving trust_score only:', trustUpdateError.message);
      await supabase
        .from('workers')
        .update({ trust_score: aiAdjustedScore })
        .eq('user_id', worker.user_id);
    }
    console.log(`[PAYOUT] confirm complete — job: ${jobId} released_to: ${releasedTo}`);

    return Response.json({
      success: true,
      job_id: jobId,
      status: 'completed',
      released_to: releasedTo,
      worker_name: workerName,
      amount_display: formatNaira(job.amount_kobo),
      ...(nipReference ? { nip_reference: nipReference } : {}),
      ...(releasedTo === 'wallet'
        ? {
            wallet_note:
              'Payment added to wallet. Set up a bank account to enable auto-transfer next time.',
          }
        : {}),
    });
  } catch (err) {
    console.error('[PAYOUT] unexpected top-level error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
