'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Copy, Check, CheckCircle2, Loader2, Zap } from 'lucide-react';
import Script from 'next/script';
import { formatNaira } from '@/lib/utils';

declare global {
  interface Window {
    squad: new (config: {
      key: string;
      email: string;
      amount: number;
      currency_code: string;
      transaction_ref: string;
      onSuccess: () => void;
      onClose: () => void;
      onLoad?: () => void;
    }) => { setup: () => void; open: () => void };
  }
}

// ─── Types ─────────────────────────────────────────────────────────────────────

type StatusData = {
  status: string;
  job: {
    id: string;
    description: string;
    address: string | null;
    amount_kobo: number;
  };
  worker: {
    name: string;
    virtual_account_number: string | null;
  };
};

type PageState = 'loading' | 'waiting' | 'received' | 'error';

// ─── Animated waiting dots ──────────────────────────────────────────────────────

function AnimatedDots() {
  return (
    <span className="inline-flex items-center gap-1.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-2 h-2 rounded-full bg-gray-400 animate-bounce"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </span>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────

function PayContent() {
  const { jobId } = useParams<{ jobId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get('demo') === '1';
  const customerId = searchParams.get('as') ?? '';

  const [pageState, setPageState] = useState<PageState>('loading');
  const [details, setDetails] = useState<StatusData | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');
  const [squadReady, setSquadReady] = useState(false);

  const activeRef = useRef(true);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // ── Status polling ─────────────────────────────────────────────────────────

  useEffect(() => {
    activeRef.current = true;

    async function fetchStatus(): Promise<StatusData> {
      const res = await fetch(`/api/jobs/${jobId}/status`);
      if (!res.ok) throw new Error('not-found');
      return res.json() as Promise<StatusData>;
    }

    function scheduleIfReceived(status: string) {
      if (status === 'escrow_held' || status === 'completed') {
        setPageState('received');
        timerRef.current = setTimeout(() => {
          if (activeRef.current) router.push(`/customer/jobs/${jobId}${customerId ? `?as=${customerId}` : ''}`);
        }, 1500);
        return true;
      }
      return false;
    }

    async function pollStatus() {
      try {
        const data = await fetchStatus();
        if (!activeRef.current) return;
        if (!scheduleIfReceived(data.status)) {
          timerRef.current = setTimeout(pollStatus, 2000);
        }
      } catch {
        if (!activeRef.current) return;
        timerRef.current = setTimeout(pollStatus, 2000);
      }
    }

    // Initial load: hydrate all page data, then start polling
    fetchStatus()
      .then((data) => {
        if (!activeRef.current) return;
        setDetails(data);
        if (!scheduleIfReceived(data.status)) {
          setPageState('waiting');
          timerRef.current = setTimeout(pollStatus, 2000);
        }
      })
      .catch(() => {
        if (!activeRef.current) return;
        setPageState('error');
        setErrorMsg('Could not load job details. Please refresh the page.');
      });

    return () => {
      activeRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [jobId, router]);

  // ── Copy account number ────────────────────────────────────────────────────

  async function handleCopy() {
    const number = details?.worker.virtual_account_number;
    if (!number) return;
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable (plain HTTP) — silent fail
    }
  }

  // ── Squad Payment Modal ────────────────────────────────────────────────────

  async function handleSquadPay() {
    setModalLoading(true);
    setModalError('');
    try {
      console.log('[pay] calling initiate-payment for job', jobId);
      const res = await fetch(`/api/jobs/${jobId}/initiate-payment`, { method: 'POST' });
      console.log('[pay] initiate-payment response status:', res.status);
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        transaction_ref?: string;
        amount_kobo?: number;
        email?: string;
        public_key?: string;
      };
      console.log('[pay] initiate-payment response body:', data);
      if (!res.ok || !data.success || !data.transaction_ref) {
        console.error('[pay] initiate-payment failed:', data.error);
        setModalError(data.error ?? 'Could not start payment. Please try again.');
        setModalLoading(false);
        return;
      }
      console.log('[pay] window.squad type:', typeof window.squad);
      if (typeof window.squad !== 'function') {
        setModalError('Payment widget not loaded. Please refresh the page.');
        setModalLoading(false);
        return;
      }
      console.log('[pay] opening Squad modal with ref:', data.transaction_ref, 'amount_kobo:', data.amount_kobo, 'public_key starts with:', data.public_key?.slice(0, 10));
      const instance = new window.squad({
        key: data.public_key!,
        email: data.email!,
        amount: data.amount_kobo!,
        currency_code: 'NGN',
        transaction_ref: data.transaction_ref,
        onLoad: () => console.log('[squad] modal loaded'),
        onSuccess: () => {
          console.log('[squad] onSuccess fired — firing verify-payment (non-blocking)');
          // Fire-and-forget: don't await, so Squad's modal can close immediately.
          // The polling loop is already running and will detect escrow_held → redirect.
          fetch(`/api/jobs/${jobId}/verify-payment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transaction_ref: data.transaction_ref }),
          }).catch((err) => console.error('[squad] verify-payment call failed:', err));
        },
        onClose: () => setModalLoading(false),
      });
      instance.setup();
      instance.open();
    } catch (err) {
      console.error('[pay] unexpected error in handleSquadPay:', err);
      setModalError('Network error — please try again.');
      setModalLoading(false);
    }
  }

  // ── Demo simulate ──────────────────────────────────────────────────────────

  async function handleSimulate() {
    setSimulating(true);
    setSimError('');
    try {
      const res = await fetch('/api/demo/simulate-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) {
        setSimError(data.error ?? 'Simulation failed. Check the console.');
      }
      // On success: polling loop will catch the status change automatically.
    } catch {
      setSimError('Network error — try again.');
    } finally {
      setSimulating(false);
    }
  }

  // ── Loading / error states ──────────────────────────────────────────────────

  if (pageState === 'loading') {
    return (
      <main className="flex items-center justify-center min-h-screen bg-gray-50">
        <Loader2 size={28} className="text-green-600 animate-spin" />
      </main>
    );
  }

  if (pageState === 'error') {
    return (
      <main className="flex flex-col items-center justify-center min-h-screen bg-gray-50 px-4 text-center">
        <p className="text-gray-600 mb-4">{errorMsg}</p>
        <button
          onClick={() => window.location.reload()}
          className="text-green-600 text-sm underline"
        >
          Refresh page
        </button>
      </main>
    );
  }

  if (!details) return null;

  const isReceived = pageState === 'received';
  const accountNumber = details.worker.virtual_account_number ?? '—';
  const accountName = `TOOLBELT — ${details.worker.name.toUpperCase()}`;
  const amountDisplay = formatNaira(details.job.amount_kobo);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <main className="flex flex-col min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-5 pb-4">
        <h1 className="text-lg font-bold text-gray-900">Payment instructions</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Complete the bank transfer to confirm your booking.
        </p>
      </div>

      <div className="px-4 pt-4 pb-10 space-y-4">

        {/* Job summary */}
        <div className="bg-white rounded-2xl p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">Worker</p>
              <p className="font-semibold text-gray-900 text-sm">{details.worker.name}</p>
              <p className="text-sm text-gray-600 mt-1.5 leading-snug">
                {details.job.description}
              </p>
              {details.job.address && (
                <p className="text-xs text-gray-400 mt-1">{details.job.address}</p>
              )}
            </div>
            <div className="flex-shrink-0 text-right">
              <p className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">Amount</p>
              <p className="text-lg font-bold text-gray-900">{amountDisplay}</p>
            </div>
          </div>
        </div>

        {/* Squad Payment Modal CTA */}
        {pageState === 'waiting' && (
          <div className="bg-white rounded-2xl shadow-sm p-5 space-y-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">Pay instantly</p>
              <p className="text-xs text-gray-500 mt-0.5">
                Card, USSD, or bank transfer via Squad checkout
              </p>
            </div>
            <button
              onClick={handleSquadPay}
              disabled={modalLoading || !squadReady || isReceived}
              className="w-full rounded-2xl bg-green-600 py-4 text-sm font-semibold text-white hover:bg-green-700 active:bg-green-800 transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[52px]"
            >
              {modalLoading ? (
                <><Loader2 size={15} className="animate-spin" />Opening…</>
              ) : !squadReady ? (
                <><Loader2 size={15} className="animate-spin" />Loading…</>
              ) : (
                `Pay ${amountDisplay}`
              )}
            </button>
            {modalError && (
              <p className="text-xs text-red-600 text-center">{modalError}</p>
            )}
          </div>
        )}

        {/* Payment box */}
        <div>
          {pageState === 'waiting' && (
            <p className="text-xs text-gray-400 mb-2 px-1">Or pay directly by bank transfer</p>
          )}
          <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          {/* GTBank branding strip */}
          <div className="bg-green-800 px-4 py-3 flex items-center justify-between">
            <span className="text-white font-bold text-sm tracking-wide">GTBank</span>
            <span className="text-green-300 text-xs font-medium">Virtual Account</span>
          </div>

          <div className="p-5 space-y-5">
            <p className="text-sm text-gray-500">
              Transfer{' '}
              <span className="font-semibold text-gray-900">{amountDisplay}</span> to:
            </p>

            {/* Account number row */}
            <div className="bg-gray-50 rounded-xl px-4 py-3.5 flex items-center justify-between gap-2">
              <span className="font-mono text-2xl font-bold tracking-widest text-gray-900 select-all leading-none">
                {accountNumber}
              </span>
              <button
                onClick={handleCopy}
                className={`flex-shrink-0 flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all min-h-[36px] min-w-[76px] justify-center ${
                  copied
                    ? 'bg-green-100 text-green-700'
                    : 'bg-white text-green-700 hover:bg-green-50 border border-green-200'
                }`}
              >
                {copied ? (
                  <>
                    <Check size={13} strokeWidth={2.5} />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy size={13} />
                    Copy
                  </>
                )}
              </button>
            </div>

            {/* Account name */}
            <div>
              <p className="text-[11px] text-gray-400 uppercase tracking-wider mb-0.5">
                Account name
              </p>
              <p className="text-sm font-semibold text-gray-800 font-mono">
                {accountName}
              </p>
            </div>

            {/* Helper text */}
            <p className="text-sm text-gray-500 leading-relaxed border-t border-gray-100 pt-4">
              Open your banking app and complete the transfer. We&apos;ll update this page
              automatically when payment is confirmed.
            </p>
          </div>
          </div>
        </div>

        {/* Status indicator */}
        <div
          className={`rounded-2xl px-5 py-4 flex items-center gap-3 transition-all duration-300 ${
            isReceived
              ? 'bg-green-50 border border-green-200'
              : 'bg-white border border-gray-100 shadow-sm'
          }`}
        >
          {isReceived ? (
            <>
              <CheckCircle2 size={22} className="text-green-600 flex-shrink-0" />
              <div>
                <p className="text-sm font-semibold text-green-800">Payment received!</p>
                <p className="text-xs text-green-600 mt-0.5">Redirecting you now…</p>
              </div>
            </>
          ) : (
            <>
              <AnimatedDots />
              <p className="text-sm text-gray-500">Waiting for payment…</p>
            </>
          )}
        </div>

        {/* Demo button — only visible when ?demo=1 */}
        {isDemo && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center gap-1.5 text-amber-600 text-xs font-semibold uppercase tracking-wider">
              <Zap size={12} />
              Demo mode
            </div>
            <button
              onClick={handleSimulate}
              disabled={simulating || isReceived}
              className="w-full rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 py-4 text-sm font-semibold text-amber-700 hover:bg-amber-100 active:bg-amber-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {simulating ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Triggering webhook…
                </>
              ) : (
                <>
                  <Zap size={15} />
                  [Demo] Simulate this payment
                </>
              )}
            </button>
            {simError && (
              <p className="text-xs text-red-600 text-center">{simError}</p>
            )}
          </div>
        )}
      </div>

      <Script
        src="https://checkout.squadco.com/widget/squad.min.js"
        strategy="lazyOnload"
        onReady={() => setSquadReady(true)}
      />
    </main>
  );
}

export default function PayPage() {
  return (
    <Suspense>
      <PayContent />
    </Suspense>
  );
}
