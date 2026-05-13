import { supabase } from '@/lib/supabase';

const DEMO_PHONES = ['08011110010', '08011110001', '08011110002']; // Kemi, Tunde, Ade

export async function GET() {
  const { data: users, error } = await supabase
    .from('users')
    .select('id, name, role, phone')
    .in('phone', DEMO_PHONES);

  if (error) return Response.json({ error: error.message }, { status: 500 });

  const workers = (users ?? []).filter((u) => u.role === 'worker');
  const { data: workerRows } = await supabase
    .from('workers')
    .select('user_id, trade')
    .in('user_id', workers.map((w) => w.id));

  const tradeMap = new Map((workerRows ?? []).map((w) => [w.user_id, w.trade]));

  const phoneById = new Map((users ?? []).map((u) => [u.id, u.phone]));
  const personas = (users ?? [])
    .map((u) => ({ id: u.id, name: u.name, role: u.role, trade: tradeMap.get(u.id) ?? null }))
    .sort((a, b) => DEMO_PHONES.indexOf(phoneById.get(a.id) ?? '') - DEMO_PHONES.indexOf(phoneById.get(b.id) ?? ''));

  return Response.json({ personas });
}
