import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const CompleteSchema = z.object({
  worker_id: z.string().uuid(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: jobId } = await params;

    const body = await req.json();
    const parsed = CompleteSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { worker_id } = parsed.data;

    const { data: job } = await supabase
      .from('jobs')
      .select('id, status, worker_id')
      .eq('id', jobId)
      .maybeSingle();

    if (!job) {
      return Response.json({ success: false, error: 'Job not found' }, { status: 404 });
    }

    if (job.worker_id !== worker_id) {
      return Response.json({ success: false, error: 'Not authorised for this job' }, { status: 403 });
    }

    if (job.status !== 'escrow_held' && job.status !== 'in_progress') {
      return Response.json(
        { success: false, error: `Job cannot be marked complete from status: ${job.status}` },
        { status: 400 }
      );
    }

    const completedAt = new Date().toISOString();
    await supabase
      .from('jobs')
      .update({ status: 'awaiting_confirmation', completed_at: completedAt })
      .eq('id', jobId);

    return Response.json({
      success: true,
      job_id: jobId,
      status: 'awaiting_confirmation',
      completed_at: completedAt,
    });
  } catch (err) {
    console.error('[jobs/complete] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
