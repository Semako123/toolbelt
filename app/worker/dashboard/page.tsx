'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Star,
  Home,
  Briefcase,
  Wallet,
  User,
  Bell,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  TrendingUp,
  CircleCheck,
  Clock,
  AlertTriangle,
  X,
  CreditCard,
  Lock,
  Sparkles,
} from 'lucide-react';
import { formatNaira } from '@/lib/utils';

interface DashboardData {
  worker: {
    id: string;
    name: string;
    trade: string;
    tier: number;
    trust_score: number;
    ai_trust_multiplier: number;
    jobs_completed: number;
    total_earnings_kobo: number;
    wallet_balance_kobo: number;
    squad_virtual_account_number: string | null;
  };
  credit: {
    eligible: boolean;
    max_loan_kobo: number;
    max_loan_display: string | null;
    monthly_rate_percent: number;
  };
  recent_jobs: Array<{
    id: string;
    customer_name: string;
    description: string;
    amount_kobo: number;
    status: string;
    created_at: string;
  }>;
}

interface StoredSnapshot {
  wallet_balance_kobo: number;
  jobs_completed: number;
  trust_score: number;
}

function useCountUp(target: number, from = 0, duration = 1000) {
  const [value, setValue] = useState(from);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (target === from) {
      setValue(target);
      return;
    }
    setValue(from);
    const start = Date.now();
    const step = () => {
      const elapsed = Date.now() - start;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(from + (target - from) * eased));
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step);
      }
    };
    frameRef.current = requestAnimationFrame(step);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [target, from, duration]);

  return value;
}

type StatusKey =
  | 'pending_payment'
  | 'escrow_held'
  | 'in_progress'
  | 'awaiting_confirmation'
  | 'completed'
  | 'disputed'
  | 'cancelled';

const STATUS_CONFIG: Record<StatusKey, { label: string; color: string; Icon: React.ElementType }> = {
  pending_payment: { label: 'Awaiting payment', color: 'text-amber-600 bg-amber-50', Icon: Clock },
  escrow_held: { label: 'Escrow held', color: 'text-blue-600 bg-blue-50', Icon: Lock },
  in_progress: { label: 'In progress', color: 'text-blue-600 bg-blue-50', Icon: Clock },
  awaiting_confirmation: { label: 'Awaiting confirm', color: 'text-orange-600 bg-orange-50', Icon: Clock },
  completed: { label: 'Completed', color: 'text-green-600 bg-green-50', Icon: CircleCheck },
  disputed: { label: 'Disputed', color: 'text-red-600 bg-red-50', Icon: AlertTriangle },
  cancelled: { label: 'Cancelled', color: 'text-gray-500 bg-gray-100', Icon: X },
};

const TIER_CONFIG = [
  { label: 'Tier 0', color: 'bg-gray-200 text-gray-600' },
  { label: 'Tier 1', color: 'bg-blue-100 text-blue-700' },
  { label: 'Tier 2', color: 'bg-purple-100 text-purple-700' },
  { label: 'Tier 3', color: 'bg-amber-100 text-amber-700' },
];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });
}

function DashboardContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const workerId = searchParams.get('as');

  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [accountExpanded, setAccountExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Completion animation state
  const [balanceFrom, setBalanceFrom] = useState(0);
  const [pulseJobs, setPulseJobs] = useState(false);
  const [pulseTrust, setPulseTrust] = useState(false);

  useEffect(() => {
    if (!workerId) {
      setError('No worker ID provided. Use ?as=<workerId> in the URL.');
      setLoading(false);
      return;
    }
    const storageKey = `toolbelt_dash_${workerId}`;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/worker/dashboard?worker_id=${workerId}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((d) => {
        if (controller.signal.aborted) return;
        if (d.success) {
          setData(d);

          // Check for a completion since last visit
          try {
            const raw = sessionStorage.getItem(storageKey);
            if (raw) {
              const prev = JSON.parse(raw) as StoredSnapshot;
              const delta = d.worker.wallet_balance_kobo - prev.wallet_balance_kobo;
              if (delta > 0) {
                const scoreImproved = d.worker.trust_score > prev.trust_score;
                setBalanceFrom(prev.wallet_balance_kobo);
                setToast(
                  `Job complete! ${formatNaira(delta)} added to your wallet.${scoreImproved ? ' Trust score improved.' : ''}`
                );
              }
            }
          } catch {
            // sessionStorage unavailable or corrupted — silent
          }

          // Always update snapshot for next visit
          try {
            sessionStorage.setItem(
              storageKey,
              JSON.stringify({
                wallet_balance_kobo: d.worker.wallet_balance_kobo,
                jobs_completed: d.worker.jobs_completed,
                trust_score: d.worker.trust_score,
              } satisfies StoredSnapshot)
            );
          } catch {
            // ignore
          }
        } else {
          setError(d.error ?? 'Failed to load dashboard');
        }
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError('Failed to load dashboard. Check your connection.');
        setLoading(false);
      });

    return () => controller.abort();
  }, [workerId]);

  // Dismiss toast after 4 seconds
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Pulse jobs count and trust score briefly when a completion is detected
  useEffect(() => {
    if (balanceFrom === 0) return;
    setPulseJobs(true);
    setPulseTrust(true);
    const t = setTimeout(() => {
      setPulseJobs(false);
      setPulseTrust(false);
    }, 700);
    return () => clearTimeout(t);
  }, [balanceFrom]);

  const animatedBalance = useCountUp(data?.worker.wallet_balance_kobo ?? 0, balanceFrom);

  async function copyAccount() {
    const account = data?.worker.squad_virtual_account_number;
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard not available outside HTTPS
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-600" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen px-6 text-center bg-gray-50">
        <p className="text-gray-500 text-sm">{error ?? 'Something went wrong'}</p>
      </div>
    );
  }

  const { worker, credit, recent_jobs } = data;
  const tier = TIER_CONFIG[Math.min(worker.tier, 3)];
  const creditMax = 20;
  const progressJobs = Math.min(worker.jobs_completed, creditMax);
  const progressPct = Math.round((progressJobs / creditMax) * 100);

  return (
    <main className="flex flex-col min-h-screen bg-gray-50 pb-24 relative">
      {/* Toast */}
      <div
        aria-live="polite"
        className={`fixed top-4 left-1/2 z-50 -translate-x-1/2 w-full max-w-sm px-4 transition-all duration-300 ${
          toast ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2 rounded-xl bg-gray-900 px-4 py-3 text-sm font-medium text-white shadow-lg">
          <CircleCheck size={16} className="text-green-400 shrink-0" />
          {toast}
        </div>
      </div>

      {/* Header */}
      <div className="bg-green-700 px-5 pt-12 pb-6">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-green-300 text-xs font-medium uppercase tracking-widest mb-1">
              Dashboard
            </p>
            <h1 className="text-2xl font-bold text-white leading-tight">{worker.name}</h1>
            <p className="text-green-200 text-sm mt-0.5">{worker.trade}</p>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${tier.color}`}>
              {tier.label}
            </span>
            <button
              aria-label="Notifications"
              className="w-9 h-9 rounded-full bg-green-600/50 flex items-center justify-center text-green-100 hover:bg-green-600 transition-colors"
            >
              <Bell size={18} />
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 py-4 space-y-3">
        {/* Account card */}
        <div className="rounded-2xl bg-white shadow-sm border border-gray-100 overflow-hidden">
          <button
            className="w-full flex items-center justify-between px-4 py-4 text-left min-h-[56px]"
            onClick={() => setAccountExpanded((e) => !e)}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-green-600 flex items-center justify-center shrink-0">
                <CreditCard size={16} className="text-white" />
              </div>
              <div>
                <p className="text-xs text-gray-400 leading-none mb-0.5">GTBank · Virtual Account</p>
                <p className="text-sm font-semibold text-gray-900">
                  {worker.squad_virtual_account_number
                    ? `···· ···· ${worker.squad_virtual_account_number.slice(-4)}`
                    : 'Account not yet active'}
                </p>
              </div>
            </div>
            {accountExpanded ? (
              <ChevronUp size={18} className="text-gray-400 shrink-0" />
            ) : (
              <ChevronDown size={18} className="text-gray-400 shrink-0" />
            )}
          </button>

          {accountExpanded && worker.squad_virtual_account_number && (
            <div className="px-4 pb-4 pt-2 border-t border-gray-50">
              <p className="text-xs text-gray-400 uppercase tracking-widest mb-2">Account number</p>
              <div className="flex items-center gap-3">
                <span className="text-xl font-mono font-bold text-gray-900 tracking-[0.12em]">
                  {worker.squad_virtual_account_number}
                </span>
                <button
                  onClick={copyAccount}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-medium text-gray-700 min-w-[80px] justify-center shrink-0 min-h-[40px]"
                >
                  {copied ? (
                    <>
                      <Check size={13} className="text-green-600" />
                      <span className="text-green-600">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={13} />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-gray-400 mt-1.5">
                Account name: TOOLBELT — {worker.name.toUpperCase()}
              </p>
            </div>
          )}
        </div>

        {/* Trust score widget */}
        <div className="rounded-2xl bg-white shadow-sm border border-gray-100 px-4 py-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Star size={20} className="fill-amber-400 text-amber-400" />
              <span
                className={`text-2xl font-bold text-gray-900 inline-block transition-transform duration-500 ${
                  pulseTrust ? 'scale-110' : 'scale-100'
                }`}
              >
                {Number(worker.trust_score).toFixed(1)}
              </span>
              <span className="text-sm text-gray-500">trust score</span>
            </div>
            <span
              className={`text-sm font-medium transition-colors duration-700 ${
                pulseJobs ? 'text-green-600' : 'text-gray-600'
              }`}
            >
              {worker.jobs_completed} {worker.jobs_completed === 1 ? 'job' : 'jobs'}
            </span>
          </div>
          {worker.ai_trust_multiplier !== 1.0 && (
            <div className="flex items-center gap-1.5 mb-3">
              <Sparkles
                size={12}
                className={worker.ai_trust_multiplier > 1 ? 'text-indigo-400' : 'text-amber-500'}
              />
              <span
                className={`text-xs font-medium ${
                  worker.ai_trust_multiplier > 1 ? 'text-indigo-600' : 'text-amber-600'
                }`}
              >
                {worker.ai_trust_multiplier > 1 ? '+' : ''}
                {Math.round((worker.ai_trust_multiplier - 1) * 100)}% AI behavioural signal
              </span>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-gray-400">
              <span>Progress to credit unlock</span>
              <span className="font-medium">
                {progressJobs}/{creditMax}
              </span>
            </div>
            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-green-500 rounded-full transition-all duration-1000"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Wallet balance card */}
        <div className="rounded-2xl bg-gradient-to-br from-green-600 to-green-700 px-5 py-5 shadow-sm">
          <p className="text-green-200 text-xs font-medium uppercase tracking-widest mb-1">
            Available balance
          </p>
          <p className="text-3xl font-bold text-white tabular-nums">
            {formatNaira(animatedBalance)}
          </p>
          <div className="flex items-center justify-between mt-4">
            <p className="text-green-200 text-xs">
              Total earned: {formatNaira(worker.total_earnings_kobo)}
            </p>
            <button
              className="rounded-lg bg-white/20 px-4 py-2 text-sm font-semibold text-white hover:bg-white/30 active:scale-95 transition-all min-h-[40px]"
              onClick={() => router.push(`/worker/wallet?as=${worker.id}`)}
            >
              Withdraw
            </button>
          </div>
        </div>

        {/* Credit progress / offer card */}
        {credit.eligible ? (
          <div className="rounded-2xl bg-white shadow-sm border border-green-100 px-4 py-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
                <TrendingUp size={20} className="text-green-600" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs text-gray-400 mb-0.5">Credit available</p>
                <p className="text-xl font-bold text-green-700">{credit.max_loan_display}</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {credit.monthly_rate_percent}% monthly rate
                </p>
              </div>
            </div>
            <button
              onClick={() => router.push(`/worker/credit?as=${worker.id}`)}
              className="mt-4 w-full rounded-xl bg-green-600 py-3 text-sm font-semibold text-white hover:bg-green-700 active:scale-[0.98] transition-all min-h-[44px]"
            >
              View credit profile
            </button>
          </div>
        ) : (
          <div className="rounded-2xl bg-white shadow-sm border border-gray-100 px-4 py-4">
            <div className="flex items-start gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
                <TrendingUp size={20} className="text-gray-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-gray-800">Credit unlocks at 20 jobs</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  You&apos;re at {worker.jobs_completed} of 20.{' '}
                  {creditMax - worker.jobs_completed} more to go.
                </p>
              </div>
            </div>
            <div className="space-y-1">
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gray-400 rounded-full transition-all duration-1000"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-xs text-gray-400 text-right">
                {progressJobs}/{creditMax} jobs
              </p>
            </div>
          </div>
        )}

        {/* Recent jobs */}
        <div>
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-widest px-1 mb-2">
            Recent jobs
          </h2>
          {recent_jobs.length === 0 ? (
            <div className="rounded-2xl bg-white shadow-sm border border-gray-100 px-4 py-8 text-center">
              <p className="text-sm text-gray-400">
                No jobs yet. Share your account number to get hired.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-white shadow-sm border border-gray-100 overflow-hidden divide-y divide-gray-50">
              {recent_jobs.map((job) => {
                const statusKey = job.status as StatusKey;
                const cfg = STATUS_CONFIG[statusKey] ?? STATUS_CONFIG.cancelled;
                const { Icon } = cfg;
                return (
                  <button
                    key={job.id}
                    onClick={() => router.push(`/worker/jobs/${job.id}?as=${worker.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-gray-50 active:bg-gray-100 transition-colors min-h-[64px]"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {job.customer_name}
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-1.5 py-0.5 rounded-full whitespace-nowrap ${cfg.color}`}
                        >
                          <Icon size={11} />
                          {cfg.label}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400 truncate">{job.description}</p>
                    </div>
                    <div className="text-right shrink-0 ml-2">
                      <p className="text-sm font-semibold text-gray-900">
                        {formatNaira(job.amount_kobo)}
                      </p>
                      <p className="text-xs text-gray-400">{formatDate(job.created_at)}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom navigation */}
      <nav className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-white border-t border-gray-100 z-40">
        <div className="flex items-center justify-around py-1">
          {(
            [
              { icon: Home, label: 'Home', active: true, href: null },
              { icon: Briefcase, label: 'Jobs', active: false, href: null },
              { icon: Wallet, label: 'Wallet', active: false, href: `/worker/wallet?as=${worker.id}` },
              { icon: User, label: 'Profile', active: false, href: null },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                onClick={() => item.href && router.push(item.href)}
                className={`flex flex-col items-center gap-1 px-5 py-2.5 min-w-[64px] min-h-[56px] justify-center transition-colors ${
                  item.active ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Icon size={22} />
                <span className="text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </main>
  );
}

export default function WorkerDashboardPage() {
  return (
    <Suspense>
      <DashboardContent />
    </Suspense>
  );
}
