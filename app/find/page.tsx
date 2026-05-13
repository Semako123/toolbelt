'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { Search, Star, MapPin } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { formatNaira } from '@/lib/utils';

// ─── Types ────────────────────────────────────────────────────────────────────

interface WorkerResult {
  user_id: string;
  trade: string;
  squad_virtual_account_number: string | null;
  trust_score: number;
  jobs_completed: number;
  total_earnings_kobo: number;
  users: {
    id: string;
    name: string;
    address: string | null;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const TRADE_CHIPS = [
  { label: 'All', value: '' },
  { label: 'Plumber', value: 'plumber' },
  { label: 'Electrician', value: 'electrician' },
  { label: 'Painter', value: 'painter' },
  { label: 'AC Tech', value: 'ac_tech' },
] as const;

const RATING_CHIPS = [
  { label: 'Any rating', value: 0 },
  { label: '4.0+', value: 4 },
  { label: '4.5+', value: 4.5 },
] as const;

// Reasonable Lagos market starting rates per trade (in kobo)
const STARTING_RATE_KOBO: Record<string, number> = {
  plumber: 500_000,
  electrician: 300_000,
  painter: 800_000,
  ac_tech: 600_000,
};

const AVATAR_COLORS = [
  'bg-green-500',
  'bg-blue-500',
  'bg-purple-500',
  'bg-orange-500',
  'bg-rose-500',
  'bg-teal-500',
  'bg-indigo-500',
  'bg-amber-500',
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function avatarColor(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

function initials(name: string): string {
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}

function extractArea(address: string | null): string {
  if (!address) return 'Lagos';
  const parts = address.split(',').map((p) => p.trim());
  // e.g. "22 Herbert Macaulay Way, Yaba, Lagos" → "Yaba"
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

// ─── Skeleton card ────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm animate-pulse">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-gray-200 flex-shrink-0" />
        <div className="flex-1 space-y-2">
          <div className="h-4 bg-gray-200 rounded-md w-2/5" />
          <div className="h-3 bg-gray-200 rounded-md w-1/3" />
        </div>
        <div className="w-14 h-9 bg-gray-200 rounded-lg" />
      </div>
      <div className="mt-3 flex items-center justify-between">
        <div className="h-3 bg-gray-200 rounded-md w-1/4" />
        <div className="h-3 bg-gray-200 rounded-md w-1/5" />
      </div>
    </div>
  );
}

// ─── Worker card ──────────────────────────────────────────────────────────────

function WorkerCard({ worker, customerId }: { worker: WorkerResult; customerId: string | null }) {
  const name = worker.users.name;
  const area = extractArea(worker.users.address);
  const color = avatarColor(name);
  const startRate = formatNaira(STARTING_RATE_KOBO[worker.trade] ?? 500_000);
  const bookHref = `/customer/book/${worker.user_id}${customerId ? `?as=${customerId}` : ''}`;

  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm">
      <div className="flex items-start gap-3">
        {/* Initials avatar */}
        <div
          className={`flex-shrink-0 w-12 h-12 rounded-full ${color} flex items-center justify-center`}
        >
          <span className="text-white text-sm font-bold tracking-wide">
            {initials(name)}
          </span>
        </div>

        {/* Info block */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 text-sm leading-tight truncate">
                {name}
              </p>
              <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
                <span className="capitalize">{capitalise(worker.trade)}</span>
                <span className="text-gray-300">·</span>
                <MapPin size={10} className="text-gray-400 flex-shrink-0" />
                <span className="truncate">{area}</span>
              </p>
            </div>

            <Link
              href={bookHref}
              className="flex-shrink-0 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 active:bg-green-800 transition-colors min-h-[36px] flex items-center"
            >
              Book
            </Link>
          </div>

          {/* Score + rate row */}
          <div className="mt-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1">
              <Star
                size={13}
                className="fill-amber-400 text-amber-400 flex-shrink-0"
              />
              <span className="text-sm font-semibold text-gray-900">
                {worker.trust_score.toFixed(1)}
              </span>
              <span className="text-xs text-gray-400">
                ({worker.jobs_completed} job{worker.jobs_completed !== 1 ? 's' : ''})
              </span>
            </div>
            <span className="text-xs text-gray-500">From {startRate}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function FindContent() {
  const searchParams = useSearchParams();
  const customerId = searchParams.get('as');

  const [query, setQuery] = useState('');
  const [trade, setTrade] = useState('plumber'); // Plumber selected by default
  const [minRating, setMinRating] = useState(0);
  const [workers, setWorkers] = useState<WorkerResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [searched, setSearched] = useState(false);

  const fetchWorkers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (trade) params.set('trade', trade);
      if (minRating > 0) params.set('min_rating', String(minRating));

      const res = await fetch(`/api/workers/search?${params}`);
      const json = await res.json() as { workers?: WorkerResult[] };
      setWorkers(json.workers ?? []);
    } catch {
      setWorkers([]);
    } finally {
      setLoading(false);
      setSearched(true);
    }
  }, [query, trade, minRating]);

  // Debounce: 250 ms after the last state change
  useEffect(() => {
    const t = setTimeout(fetchWorkers, 250);
    return () => clearTimeout(t);
  }, [fetchWorkers]);

  const resultLabel =
    workers.length === 0
      ? null
      : `${workers.length} worker${workers.length !== 1 ? 's' : ''} found`;

  return (
    <main className="flex flex-col min-h-screen bg-gray-50">
      {/* ── Sticky search + filter header ───────────────────────────────── */}
      <div className="sticky top-0 z-10 bg-white border-b border-gray-100 shadow-sm px-4 pt-4 pb-3">
        {/* Brand header */}
        <div className="mb-3">
          <p className="text-[10px] font-bold text-green-600 uppercase tracking-widest leading-none mb-0.5">Toolbelt</p>
          <h1 className="text-base font-bold text-gray-900 leading-tight">Find a worker</h1>
        </div>
        {/* Search bar */}
        <div className="relative">
          <Search
            size={17}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
          />
          <input
            type="search"
            placeholder="What do you need fixed?"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-gray-50 pl-10 pr-4 py-3 text-sm focus:border-green-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-green-500 transition-colors"
          />
        </div>

        {/* Filter chips row */}
        <div className="mt-3 flex gap-2 overflow-x-auto scrollbar-hide pb-0.5">
          {/* Trade chips */}
          {TRADE_CHIPS.map((chip) => (
            <button
              key={chip.value}
              onClick={() => setTrade(chip.value)}
              className={`flex-shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                trade === chip.value
                  ? 'bg-green-600 text-white shadow-sm'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {chip.label}
            </button>
          ))}

          {/* Divider */}
          <div className="flex-shrink-0 w-px bg-gray-200 self-stretch my-1" />

          {/* Rating chips */}
          {RATING_CHIPS.map((chip) => (
            <button
              key={chip.value}
              onClick={() => setMinRating(chip.value)}
              className={`flex-shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                minRating === chip.value
                  ? 'bg-green-600 text-white shadow-sm'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Results ──────────────────────────────────────────────────────── */}
      <div className="flex-1 px-4 pt-4 pb-8">
        {loading ? (
          <div className="space-y-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : workers.length === 0 && searched ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="text-5xl mb-4">🔍</div>
            <p className="text-gray-600 font-medium">No workers found</p>
            <p className="text-gray-400 text-sm mt-1">
              Try a different trade or clear the search.
            </p>
          </div>
        ) : (
          <>
            {resultLabel && (
              <p className="text-xs text-gray-400 mb-3">{resultLabel}</p>
            )}
            <div className="space-y-3">
              {workers.map((w) => (
                <WorkerCard key={w.user_id} worker={w} customerId={customerId} />
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default function FindPage() {
  return (
    <Suspense>
      <FindContent />
    </Suspense>
  );
}
