import { supabase } from '@/lib/supabase';

type WorkerRow = {
  squad_virtual_account_number: string | null;
  users: { name: string };
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: jobId } = await params;

  const { data: job, error: jobError } = await supabase
    .from('jobs')
    .select('id, description, address, amount_kobo, status, worker_id')
    .eq('id', jobId)
    .single();

  if (jobError || !job) {
    return Response.json({ error: 'Job not found' }, { status: 404 });
  }

  const { data: workerRaw } = await supabase
    .from('workers')
    .select('squad_virtual_account_number, users!inner(name)')
    .eq('user_id', job.worker_id)
    .single();

  const worker = workerRaw as unknown as WorkerRow | null;

  return Response.json({
    status: job.status,
    job: {
      id: job.id,
      description: job.description,
      address: job.address,
      amount_kobo: job.amount_kobo,
    },
    worker: {
      name: worker?.users?.name ?? 'Worker',
      virtual_account_number: worker?.squad_virtual_account_number ?? null,
    },
  });
}
