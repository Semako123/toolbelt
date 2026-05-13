import { supabase } from '@/lib/supabase';

type WorkerRow = {
  user_id: string;
  trade: string;
  trust_score: number;
  jobs_completed: number;
  squad_virtual_account_number: string | null;
  users: {
    id: string;
    name: string;
    address: string | null;
    tier: number;
  };
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const { data, error } = await supabase
    .from('workers')
    .select(`
      user_id,
      trade,
      trust_score,
      jobs_completed,
      squad_virtual_account_number,
      users!inner(id, name, address, tier)
    `)
    .eq('user_id', id)
    .single();

  if (error || !data) {
    return Response.json({ error: 'Worker not found' }, { status: 404 });
  }

  return Response.json({ worker: data as unknown as WorkerRow });
}
