import { supabase } from '@/lib/supabase';
import { getMerchantBalance } from '@/lib/squad';

export async function GET() {
  const result: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
  };

  let ok = true;

  try {
    const { error } = await supabase.from('users').select('count').limit(1);
    result.supabase = error ? `error: ${error.message}` : 'connected';
    if (error) ok = false;
  } catch (err) {
    result.supabase = `error: ${String(err)}`;
    ok = false;
  }

  try {
    const balance = await getMerchantBalance();
    result.squad = { connected: true, merchant_balance_kobo: balance.data?.balance };
  } catch (err) {
    result.squad = { connected: false, error: String(err) };
    ok = false;
  }

  result.status = ok ? 'ok' : 'degraded';

  return Response.json(result, { status: 200 });
}
