import { supabase } from '@/lib/supabase';
import {
  scoreCredit,
  calculateMonthlyEarnings,
  calculateAffordableRepayment,
} from '@/lib/credit';
import { formatNaira } from '@/lib/utils';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workerId = searchParams.get('worker_id');

    if (!workerId || !/^[0-9a-f-]{36}$/i.test(workerId)) {
      return Response.json(
        { success: false, error: 'worker_id query param is required and must be a UUID' },
        { status: 400 }
      );
    }

    // Fetch worker + user
    const { data: worker } = await supabase
      .from('workers')
      .select('*, users!inner(name)')
      .eq('user_id', workerId)
      .maybeSingle();

    if (!worker) {
      return Response.json({ success: false, error: 'Worker not found' }, { status: 404 });
    }

    // Fetch all jobs for this worker
    const { data: allJobs } = await supabase
      .from('jobs')
      .select('amount_kobo, customer_id, customer_rating, created_at, status')
      .eq('worker_id', workerId);

    const completedJobs = (allJobs ?? []).filter((j) => j.status === 'completed');
    const disputedJobs = (allJobs ?? []).filter((j) => j.status === 'disputed');

    // Compute features
    const totalVolumeKobo = completedJobs.reduce((sum, j) => sum + j.amount_kobo, 0);

    const customerCounts = new Map<string, number>();
    completedJobs.forEach((j) => {
      customerCounts.set(j.customer_id, (customerCounts.get(j.customer_id) ?? 0) + 1);
    });
    const uniqueCustomers = customerCounts.size;
    const repeatCustomers = Array.from(customerCounts.values()).filter((c) => c > 1).length;
    const repeatCustomerRate = uniqueCustomers > 0 ? repeatCustomers / uniqueCustomers : 0;

    const totalJobs = (allJobs ?? []).length;
    const disputeRate = totalJobs > 0 ? disputedJobs.length / totalJobs : 0;

    const ratings = completedJobs
      .map((j) => j.customer_rating)
      .filter((r): r is number => r !== null);
    const avgCustomerRating =
      ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0;

    // Volume consistency: 0.8 if jobs span >3 calendar months, else 0.3
    const months = new Set(completedJobs.map((j) => j.created_at.slice(0, 7)));
    const volumeConsistency = months.size > 3 ? 0.8 : 0.3;

    const features = {
      jobs_completed: worker.jobs_completed,
      total_volume_kobo: totalVolumeKobo,
      unique_customers: uniqueCustomers,
      repeat_customer_rate: repeatCustomerRate,
      dispute_rate: disputeRate,
      volume_consistency: volumeConsistency,
      avg_customer_rating: Math.round(avgCustomerRating * 10) / 10,
    };

    // Cash-flow-aware repayment sizing
    const earnings = await calculateMonthlyEarnings(workerId);
    const maxMonthlyRepayment = calculateAffordableRepayment(earnings);

    const creditOffer = scoreCredit(features, maxMonthlyRepayment);

    return Response.json({
      success: true,
      worker_id: workerId,
      worker_name: (worker as { users?: { name?: string } }).users?.name ?? null,
      features,
      monthly_earnings: earnings,
      credit_offer: {
        ...creditOffer,
        max_loan_display: formatNaira(creditOffer.max_loan_kobo),
        loan_options: creditOffer.loan_options.map((o) => ({
          ...o,
          principal_display: formatNaira(o.principal_kobo),
          monthly_payment_display: formatNaira(o.monthly_payment_kobo),
          total_interest_display: formatNaira(o.total_interest_kobo),
        })),
      },
    });
  } catch (err) {
    console.error('[credit/profile] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
