import { supabase } from '@/lib/supabase';
import { scoreCredit } from '@/lib/credit';
import { formatNaira } from '@/lib/utils';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workerId = searchParams.get('worker_id');

    if (!workerId || !/^[0-9a-f-]{36}$/i.test(workerId)) {
      return Response.json(
        { success: false, error: 'worker_id is required and must be a UUID' },
        { status: 400 }
      );
    }

    // Fetch worker joined with user (name + tier)
    const { data: worker, error: workerErr } = await supabase
      .from('workers')
      .select('*, users!inner(name, tier)')
      .eq('user_id', workerId)
      .maybeSingle();

    if (workerErr || !worker) {
      return Response.json({ success: false, error: 'Worker not found' }, { status: 404 });
    }

    // Fetch recent 5 jobs for this worker
    const { data: recentJobsRaw } = await supabase
      .from('jobs')
      .select('id, description, amount_kobo, status, created_at, customer_id')
      .eq('worker_id', workerId)
      .order('created_at', { ascending: false })
      .limit(5);

    const recentJobs = recentJobsRaw ?? [];

    // Resolve customer names for recent jobs
    const customerIds = [...new Set(recentJobs.map((j) => j.customer_id))];
    let customerNames: Record<string, string> = {};
    if (customerIds.length > 0) {
      const { data: customers } = await supabase
        .from('users')
        .select('id, name')
        .in('id', customerIds);
      if (customers) {
        customerNames = Object.fromEntries(customers.map((c) => [c.id, c.name]));
      }
    }

    // Fetch all jobs to compute credit scoring features
    const { data: allJobs } = await supabase
      .from('jobs')
      .select('amount_kobo, customer_id, customer_rating, created_at, status')
      .eq('worker_id', workerId);

    const completedJobs = (allJobs ?? []).filter((j) => j.status === 'completed');
    const disputedJobs = (allJobs ?? []).filter((j) => j.status === 'disputed');
    const totalJobCount = (allJobs ?? []).length;

    const totalVolumeKobo = completedJobs.reduce((sum, j) => sum + j.amount_kobo, 0);

    const customerCounts = new Map<string, number>();
    completedJobs.forEach((j) => {
      customerCounts.set(j.customer_id, (customerCounts.get(j.customer_id) ?? 0) + 1);
    });
    const uniqueCustomers = customerCounts.size;
    const repeatCustomers = Array.from(customerCounts.values()).filter((c) => c > 1).length;
    const repeatCustomerRate = uniqueCustomers > 0 ? repeatCustomers / uniqueCustomers : 0;
    const disputeRate = totalJobCount > 0 ? disputedJobs.length / totalJobCount : 0;

    const ratings = completedJobs
      .map((j) => j.customer_rating)
      .filter((r): r is number => r !== null);
    const avgCustomerRating =
      ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0;

    const months = new Set(completedJobs.map((j) => j.created_at.slice(0, 7)));
    const volumeConsistency = months.size > 3 ? 0.8 : 0.3;

    const creditOffer = scoreCredit({
      jobs_completed: worker.jobs_completed,
      total_volume_kobo: totalVolumeKobo,
      unique_customers: uniqueCustomers,
      repeat_customer_rate: repeatCustomerRate,
      dispute_rate: disputeRate,
      volume_consistency: volumeConsistency,
      avg_customer_rating: Math.round(avgCustomerRating * 10) / 10,
    });

    const workerUser = worker.users as { name: string; tier: number };

    return Response.json({
      success: true,
      worker: {
        id: workerId,
        name: workerUser.name,
        trade: worker.trade,
        tier: workerUser.tier,
        trust_score: worker.trust_score,
        ai_trust_multiplier: typeof worker.ai_trust_multiplier === 'number' ? worker.ai_trust_multiplier : 1.0,
        jobs_completed: worker.jobs_completed,
        total_earnings_kobo: worker.total_earnings_kobo,
        wallet_balance_kobo: worker.wallet_balance_kobo,
        squad_virtual_account_number: worker.squad_virtual_account_number,
      },
      credit: {
        eligible: creditOffer.eligible,
        max_loan_kobo: creditOffer.max_loan_kobo,
        max_loan_display: creditOffer.eligible ? formatNaira(creditOffer.max_loan_kobo) : null,
        monthly_rate_percent: creditOffer.monthly_rate_percent,
      },
      recent_jobs: recentJobs.map((j) => ({
        id: j.id,
        customer_name: customerNames[j.customer_id] ?? 'Customer',
        description: j.description,
        amount_kobo: j.amount_kobo,
        status: j.status,
        created_at: j.created_at,
      })),
    });
  } catch (err) {
    console.error('[dashboard] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
