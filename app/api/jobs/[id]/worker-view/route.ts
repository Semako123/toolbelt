import { supabase } from '@/lib/supabase';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: jobId } = await params;

    const { data: job, error: jobError } = await supabase
      .from('jobs')
      .select('id, description, address, amount_kobo, status, worker_id, customer_id, customer_rating, customer_comment')
      .eq('id', jobId)
      .maybeSingle();

    if (jobError || !job) {
      return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
    }

    const { data: customer } = await supabase
      .from('users')
      .select('name, phone, address')
      .eq('id', job.customer_id)
      .maybeSingle();

    return Response.json({
      success: true,
      job: {
        id: job.id,
        description: job.description,
        address: job.address,
        amount_kobo: job.amount_kobo,
        status: job.status,
        worker_id: job.worker_id,
        customer_id: job.customer_id,
        customer_rating: job.customer_rating ?? null,
        customer_comment: job.customer_comment ?? null,
      },
      customer: {
        name: customer?.name ?? 'Customer',
        phone: customer?.phone ?? null,
        address: customer?.address ?? null,
      },
    });
  } catch (err) {
    console.error('[jobs/worker-view] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
