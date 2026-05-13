import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

type UserData = {
  id: string;
  name: string;
  address: string | null;
  tier: number;
};

type WorkerRow = {
  user_id: string;
  trade: string;
  squad_virtual_account_number: string | null;
  trust_score: number;
  jobs_completed: number;
  total_earnings_kobo: number;
  users: UserData;
};

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const q = searchParams.get('q')?.trim() ?? '';
  const trade = searchParams.get('trade')?.trim() ?? '';
  const minRating = parseFloat(searchParams.get('min_rating') ?? '') || 0;

  const { data, error } = await supabase
    .from('workers')
    .select(`
      user_id,
      trade,
      squad_virtual_account_number,
      trust_score,
      jobs_completed,
      total_earnings_kobo,
      users!inner(id, name, address, tier)
    `)
    .order('trust_score', { ascending: false });

  if (error) {
    console.error('[workers/search]', error.message);
    return NextResponse.json({ error: 'Search failed' }, { status: 500 });
  }

  let workers = (data ?? []) as unknown as WorkerRow[];

  // Only workers who have completed Tier 1 onboarding (payment-ready)
  workers = workers.filter((w) => w.users.tier >= 1);

  // Trade chip filter
  if (trade) {
    workers = workers.filter((w) => w.trade === trade);
  }

  // Min rating filter
  if (minRating > 0) {
    workers = workers.filter((w) => w.trust_score >= minRating);
  }

  // Text search: every word must appear somewhere in the worker's searchable text
  if (q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    workers = workers.filter((w) => {
      const text = [w.trade, w.users.address ?? '', w.users.name]
        .join(' ')
        .toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }

  return NextResponse.json({ workers });
}
