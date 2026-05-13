'use client';

import { useEffect, useState, Suspense } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { Star, Loader2, CircleCheck, ArrowLeft, Banknote, Wallet, ShieldCheck, Info, Check } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

// ─── Types ─────────────────────────────────────────────────────────────────────

interface JobView {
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
}

interface ReceiptData {
  releasedTo: 'bank' | 'wallet';
  workerName: string;
  amountDisplay: string;
  nipReference?: string;
  walletNote?: string;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'escrow_held'; view: JobView }
  | { kind: 'rating'; view: JobView }
  | { kind: 'submitting'; view: JobView }
  | { kind: 'receipt'; receipt: ReceiptData }
  | { kind: 'already_complete'; view: JobView }
  | { kind: 'error'; message: string };

// ─── Star rating widget ─────────────────────────────────────────────────────────

function StarRating({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const [hover, setHover] = useState(0);
  const active = hover || value;

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Star rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          aria-label={`${n} star${n !== 1 ? 's' : ''}`}
          onClick={() => onChange(n)}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          className="transition-transform active:scale-90 min-w-[44px] min-h-[44px] flex items-center justify-center"
        >
          <Star
            size={36}
            className={
              n <= active
                ? 'fill-amber-400 text-amber-400'
                : 'text-gray-200 fill-gray-200'
            }
          />
        </button>
      ))}
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────

function CustomerJobContent() {
  const { jobId } = useParams<{ jobId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const customerId = searchParams.get('as');

  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Load job data
  useEffect(() => {
    fetch(`/api/jobs/${jobId}/status`)
      .then((r) => r.json())
      .then((data: JobView & { error?: string }) => {
        if ('error' in data && data.error) {
          setPhase({ kind: 'error', message: data.error });
          return;
        }
        if (data.status === 'awaiting_confirmation') {
          setPhase({ kind: 'rating', view: data });
        } else if (data.status === 'completed') {
          setPhase({ kind: 'already_complete', view: data });
        } else if (data.status === 'escrow_held') {
          setPhase({ kind: 'escrow_held', view: data });
        } else {
          setPhase({
            kind: 'error',
            message: `Job is currently "${data.status}". Nothing to confirm yet.`,
          });
        }
      })
      .catch(() =>
        setPhase({ kind: 'error', message: 'Failed to load job. Check your connection.' })
      );
  }, [jobId]);

  // Poll for worker completion while escrow is held
  useEffect(() => {
    if (phase.kind !== 'escrow_held') return;
    const interval = setInterval(async () => {
      try {
        const r = await fetch(`/api/jobs/${jobId}/status`);
        const data: JobView & { error?: string } = await r.json();
        if (data.status === 'awaiting_confirmation') {
          clearInterval(interval);
          setPhase({ kind: 'rating', view: data });
        }
      } catch {
        // silently retry
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [phase.kind, jobId]);

  async function handleConfirm() {
    if (!customerId) {
      setSubmitError('Missing customer ID in URL (?as=<id>)');
      return;
    }
    if (rating === 0) {
      setSubmitError('Please select a star rating before confirming.');
      return;
    }

    const view = (phase as { kind: 'rating'; view: JobView }).view;
    setPhase({ kind: 'submitting', view });
    setSubmitError(null);

    try {
      const res = await fetch(`/api/jobs/${jobId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          rating,
          comment: comment.trim() || undefined,
        }),
      });

      const result = (await res.json()) as {
        success?: boolean;
        error?: string;
        released_to?: 'bank' | 'wallet';
        worker_name?: string;
        amount_display?: string;
        nip_reference?: string;
        wallet_note?: string;
      };

      if (!res.ok || !result.success) {
        setSubmitError(result.error ?? 'Could not confirm the job. Please try again.');
        setPhase({ kind: 'rating', view });
        return;
      }

      setPhase({
        kind: 'receipt',
        receipt: {
          releasedTo: result.released_to ?? 'wallet',
          workerName: result.worker_name ?? view.worker.name,
          amountDisplay: result.amount_display ?? formatNaira(view.job.amount_kobo),
          nipReference: result.nip_reference,
          walletNote: result.wallet_note,
        },
      });
    } catch {
      setSubmitError('Network error — please try again.');
      const view = (phase as { kind: 'submitting'; view: JobView }).view;
      setPhase({ kind: 'rating', view });
    }
  }

  // ── Loading ───────────────────────────────────────────────────────────────────

  if (phase.kind === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <Loader2 size={28} className="text-green-600 animate-spin" />
      </div>
    );
  }

  // ── Error ────────────────────────────────────────────────────────────────────

  if (phase.kind === 'error') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen px-6 text-center bg-gray-50">
        <p className="text-gray-500 text-sm">{phase.message}</p>
        <button
          onClick={() => router.back()}
          className="mt-4 text-green-600 text-sm underline"
        >
          Go back
        </button>
      </div>
    );
  }

  // ── Receipt (post-confirm in same session) ────────────────────────────────────

  if (phase.kind === 'receipt') {
    const { receipt } = phase;
    return (
      <main className="flex flex-col min-h-screen bg-gray-50">
        <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-3 flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100"
            aria-label="Go back"
          >
            <ArrowLeft size={20} className="text-gray-700" />
          </button>
          <h1 className="text-base font-bold text-gray-900">Payment confirmed</h1>
        </div>

        <div className="px-4 pt-6 space-y-4">
          {/* Success hero */}
          <div className="flex flex-col items-center py-8">
            <div className="w-20 h-20 rounded-full bg-green-100 flex items-center justify-center mb-4">
              <CircleCheck size={44} className="text-green-600" strokeWidth={1.5} />
            </div>
            <h2 className="text-2xl font-bold text-gray-900">Job complete!</h2>
            <p className="text-sm text-gray-500 mt-1 text-center">
              Thanks for confirming. Your feedback builds{' '}
              <span className="font-medium text-gray-700">{receipt.workerName}</span>&apos;s
              reputation.
            </p>
          </div>

          {/* Receipt card */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="bg-green-700 px-5 py-3 flex items-center justify-between">
              <span className="text-white text-sm font-bold tracking-wide">Toolbelt Receipt</span>
              <CircleCheck size={16} className="text-green-300" />
            </div>
            <div className="px-5 py-5 space-y-4">
              <div>
                <p className="text-xs text-gray-400 uppercase tracking-widest mb-0.5">Amount</p>
                <p className="text-2xl font-bold text-gray-900">{receipt.amountDisplay}</p>
              </div>

              <div className="flex items-start gap-3 rounded-xl bg-green-50 border border-green-100 px-4 py-3">
                {receipt.releasedTo === 'bank' ? (
                  <Banknote size={18} className="text-green-600 shrink-0 mt-0.5" />
                ) : (
                  <Wallet size={18} className="text-green-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-semibold text-green-800">
                    {receipt.releasedTo === 'bank'
                      ? `Payment sent to ${receipt.workerName}'s bank`
                      : `Payment added to ${receipt.workerName}'s wallet`}
                  </p>
                  {receipt.walletNote && (
                    <p className="text-xs text-green-600 mt-0.5">{receipt.walletNote}</p>
                  )}
                </div>
              </div>

              {receipt.nipReference && (
                <div>
                  <p className="text-xs text-gray-400 uppercase tracking-widest mb-0.5">
                    Transaction reference
                  </p>
                  <p className="text-xs font-mono text-gray-700 break-all">{receipt.nipReference}</p>
                </div>
              )}
            </div>
          </div>

          <button
            onClick={() => router.push('/')}
            className="w-full rounded-xl border border-gray-200 bg-white py-3.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors min-h-[48px]"
          >
            Back to home
          </button>
        </div>
      </main>
    );
  }

  // ── Already completed (page loaded with status=completed) ─────────────────────

  if (phase.kind === 'already_complete') {
    const { view } = phase;
    return (
      <main className="flex flex-col min-h-screen bg-gray-50">
        <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-3 flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100"
            aria-label="Go back"
          >
            <ArrowLeft size={20} className="text-gray-700" />
          </button>
          <h1 className="text-base font-bold text-gray-900">Job complete</h1>
        </div>
        <div className="px-4 pt-6 space-y-4">
          <div className="flex flex-col items-center py-8">
            <div className="w-20 h-20 rounded-full bg-green-100 flex items-center justify-center mb-4">
              <CircleCheck size={44} className="text-green-600" strokeWidth={1.5} />
            </div>
            <h2 className="text-xl font-bold text-gray-900">Payment released</h2>
            <p className="text-sm text-gray-500 mt-1 text-center">
              {formatNaira(view.job.amount_kobo)} released to{' '}
              <span className="font-medium text-gray-700">{view.worker.name}</span>.
            </p>
          </div>
          <button
            onClick={() => router.push('/')}
            className="w-full rounded-xl border border-gray-200 bg-white py-3.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors min-h-[48px]"
          >
            Back to home
          </button>
        </div>
      </main>
    );
  }

  // ── Escrow held (waiting for worker to mark complete) ────────────────────────

  if (phase.kind === 'escrow_held') {
    const { view } = phase;
    const steps = [
      { label: 'Payment received', done: true },
      { label: 'Worker completing', done: false, active: true },
      { label: 'Your confirmation', done: false },
      { label: 'Funds released', done: false },
    ];

    return (
      <main className="flex flex-col min-h-screen bg-gray-50 pb-10">
        <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-3 flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100 transition-colors"
            aria-label="Go back"
          >
            <ArrowLeft size={20} className="text-gray-700" />
          </button>
          <h1 className="text-base font-bold text-gray-900">Payment secured</h1>
        </div>

        <div className="px-4 pt-6 space-y-4">
          {/* Hero */}
          <div className="flex flex-col items-center py-8">
            <div className="w-24 h-24 rounded-full bg-green-100 flex items-center justify-center mb-4">
              <ShieldCheck size={52} className="text-green-600" strokeWidth={1.5} />
            </div>
            <h2 className="text-2xl font-bold text-gray-900">Your payment is safe</h2>
            <p className="text-sm text-gray-500 mt-2 text-center leading-relaxed px-4">
              <span className="font-semibold text-gray-800">{formatNaira(view.job.amount_kobo)}</span>{' '}
              is held in escrow and will only be released to{' '}
              <span className="font-semibold text-gray-800">{view.worker.name}</span> after you confirm the job is done.
            </p>
          </div>

          {/* Progress stepper */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-5">
            <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-4">Progress</p>
            <div className="flex items-start justify-between gap-1">
              {steps.map((step, i) => (
                <div key={i} className="flex flex-col items-center flex-1">
                  <div className="relative flex items-center justify-center w-full">
                    {/* connector left */}
                    {i > 0 && (
                      <div
                        className={`absolute right-1/2 top-4 h-0.5 w-full -translate-y-1/2 ${
                          steps[i - 1].done ? 'bg-green-400' : 'bg-gray-200'
                        }`}
                      />
                    )}
                    {/* dot */}
                    <div
                      className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        step.done
                          ? 'bg-green-500'
                          : step.active
                          ? 'bg-amber-400'
                          : 'bg-gray-200'
                      }`}
                    >
                      {step.done ? (
                        <Check size={14} className="text-white" strokeWidth={2.5} />
                      ) : step.active ? (
                        <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-gray-400" />
                      )}
                    </div>
                  </div>
                  <p
                    className={`text-center mt-2 leading-tight ${
                      step.done
                        ? 'text-xs font-medium text-green-700'
                        : step.active
                        ? 'text-xs font-semibold text-amber-700'
                        : 'text-xs text-gray-400'
                    }`}
                    style={{ fontSize: '10px' }}
                  >
                    {step.label}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Job summary */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
            <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-2">Job summary</p>
            <p className="text-sm text-gray-800 leading-relaxed">{view.job.description}</p>
            {view.job.address && (
              <p className="text-xs text-gray-400 mt-1.5">{view.job.address}</p>
            )}
            <div className="mt-3 pt-3 border-t border-gray-50">
              <p className="text-xl font-bold text-gray-900">{formatNaira(view.job.amount_kobo)}</p>
              <p className="text-xs text-gray-400 mt-0.5">Held securely in escrow</p>
            </div>
          </div>

          {/* Info box */}
          <div className="flex items-start gap-3 rounded-2xl bg-blue-50 border border-blue-100 px-4 py-4">
            <Info size={18} className="text-blue-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-blue-800">Waiting for {view.worker.name}</p>
              <p className="text-xs text-blue-600 mt-0.5 leading-relaxed">
                This page will update automatically when {view.worker.name} marks the job complete. You can leave and come back — your payment is safe.
              </p>
            </div>
          </div>

          <p className="text-xs text-gray-400 text-center px-4">
            Funds can only be released with your confirmation.
          </p>
        </div>
      </main>
    );
  }

  // ── Rating / confirm view ─────────────────────────────────────────────────────

  const view =
    phase.kind === 'rating'
      ? phase.view
      : (phase as { kind: 'submitting'; view: JobView }).view;

  const isSubmitting = phase.kind === 'submitting';

  return (
    <main className="flex flex-col min-h-screen bg-gray-50 pb-10">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-3 flex items-center gap-3">
        <button
          onClick={() => router.back()}
          className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100 transition-colors"
          aria-label="Go back"
        >
          <ArrowLeft size={20} className="text-gray-700" />
        </button>
        <div>
          <h1 className="text-base font-bold text-gray-900">Confirm job</h1>
          <p className="text-xs text-gray-400">{formatNaira(view.job.amount_kobo)}</p>
        </div>
      </div>

      {/* Status banner */}
      <div className="bg-amber-500 flex items-center gap-2.5 px-5 py-4">
        <CircleCheck size={18} className="text-white shrink-0" />
        <p className="text-sm font-semibold text-white">
          {view.worker.name} has marked the job complete
        </p>
      </div>

      <div className="px-4 pt-4 space-y-4">
        {/* Job summary */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
          <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-2">
            Job summary
          </p>
          <p className="text-sm text-gray-800 leading-relaxed">{view.job.description}</p>
          {view.job.address && (
            <p className="text-xs text-gray-400 mt-1.5">{view.job.address}</p>
          )}
          <div className="mt-3 pt-3 border-t border-gray-50">
            <p className="text-xl font-bold text-gray-900">{formatNaira(view.job.amount_kobo)}</p>
            <p className="text-xs text-gray-400 mt-0.5">
              Held in escrow — released on your confirmation
            </p>
          </div>
        </div>

        {/* Rating widget */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-5">
          <p className="text-sm font-semibold text-gray-900 mb-1">How did it go?</p>
          <p className="text-xs text-gray-400 mb-4">
            Your rating helps {view.worker.name} build their reputation.
          </p>
          <div className="flex justify-center mb-2">
            <StarRating value={rating} onChange={setRating} />
          </div>
          {rating > 0 && (
            <p className="text-center text-xs text-amber-600 font-medium mt-1">
              {['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent!'][rating]}
            </p>
          )}
        </div>

        {/* Comment */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
          <label
            htmlFor="comment"
            className="text-sm font-semibold text-gray-900 block mb-2"
          >
            Leave a comment{' '}
            <span className="text-xs font-normal text-gray-400">(optional)</span>
          </label>
          <textarea
            id="comment"
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Tell us how it went…"
            maxLength={500}
            className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-800 placeholder-gray-400 resize-none focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
          />
        </div>

        {/* Error */}
        {submitError && (
          <p className="text-xs text-red-600 text-center px-1">{submitError}</p>
        )}

        {/* Primary CTA */}
        <button
          onClick={handleConfirm}
          disabled={isSubmitting || rating === 0}
          className="w-full rounded-xl bg-green-600 py-4 text-sm font-semibold text-white hover:bg-green-700 active:scale-[0.98] transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[52px]"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              Releasing payment…
            </>
          ) : (
            <>
              <CircleCheck size={16} />
              Confirm completion and release payment
            </>
          )}
        </button>
        {rating === 0 && !isSubmitting && (
          <p className="text-xs text-gray-400 text-center -mt-2">
            Tap the stars above to rate first
          </p>
        )}

        {/* Secondary */}
        <button
          onClick={() => alert('Dispute reporting coming soon.')}
          disabled={isSubmitting}
          className="w-full rounded-xl border border-gray-200 bg-white py-3.5 text-sm font-medium text-gray-500 hover:bg-gray-50 active:bg-gray-100 transition-colors min-h-[48px]"
        >
          Something wasn&apos;t right
        </button>
      </div>
    </main>
  );
}

export default function CustomerJobPage() {
  return (
    <Suspense>
      <CustomerJobContent />
    </Suspense>
  );
}
