'use client';

import { useEffect, useState, Suspense } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Phone,
  MapPin,
  Copy,
  Check,
  Loader2,
  CircleCheck,
  Clock,
  AlertTriangle,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type JobStatus =
  | 'pending_payment'
  | 'escrow_held'
  | 'in_progress'
  | 'awaiting_confirmation'
  | 'completed'
  | 'disputed'
  | 'cancelled';

interface JobData {
  id: string;
  description: string;
  address: string | null;
  amount_kobo: number;
  status: JobStatus;
  worker_id: string;
  customer_rating: number | null;
  customer_comment: string | null;
}

interface CustomerData {
  name: string;
  phone: string | null;
  address: string | null;
}

interface ViewData {
  job: JobData;
  customer: CustomerData;
}

const STATUS_BANNER: Record<
  JobStatus,
  { label: string; bg: string; icon: React.ElementType }
> = {
  pending_payment: {
    label: 'Awaiting payment',
    bg: 'bg-gray-100 text-gray-700',
    icon: Clock,
  },
  escrow_held: {
    label: 'Escrow held — get started',
    bg: 'bg-green-600 text-white',
    icon: ShieldCheck,
  },
  in_progress: {
    label: 'In progress',
    bg: 'bg-blue-600 text-white',
    icon: Clock,
  },
  awaiting_confirmation: {
    label: 'Waiting for customer confirmation',
    bg: 'bg-amber-500 text-white',
    icon: Clock,
  },
  completed: {
    label: 'Job complete',
    bg: 'bg-green-600 text-white',
    icon: CircleCheck,
  },
  disputed: {
    label: 'Under dispute',
    bg: 'bg-red-600 text-white',
    icon: AlertTriangle,
  },
  cancelled: {
    label: 'Cancelled',
    bg: 'bg-gray-400 text-white',
    icon: AlertTriangle,
  },
};

function WorkerJobContent() {
  const { jobId } = useParams<{ jobId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const workerId = searchParams.get('as');

  const [data, setData] = useState<ViewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [addressCopied, setAddressCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/jobs/${jobId}/worker-view`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setData(d);
        else setError(d.error ?? 'Failed to load job');
      })
      .catch(() => setError('Failed to load job. Check your connection.'))
      .finally(() => setLoading(false));
  }, [jobId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  async function copyAddress(addr: string) {
    try {
      await navigator.clipboard.writeText(addr);
      setAddressCopied(true);
      setTimeout(() => setAddressCopied(false), 2000);
    } catch {
      // clipboard unavailable on plain HTTP
    }
  }

  async function handleMarkComplete() {
    if (!workerId || !data) return;
    setCompleting(true);
    setCompleteError(null);

    try {
      const res = await fetch(`/api/jobs/${jobId}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worker_id: workerId }),
      });
      const result = (await res.json()) as {
        success?: boolean;
        status?: string;
        error?: string;
      };

      if (!res.ok || !result.success) {
        setCompleteError(result.error ?? 'Could not mark job complete. Try again.');
        return;
      }

      setData((prev) =>
        prev
          ? { ...prev, job: { ...prev.job, status: 'awaiting_confirmation' } }
          : prev
      );
      setToast('Job marked complete. Waiting for customer to confirm.');
    } catch {
      setCompleteError('Network error — please try again.');
    } finally {
      setCompleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <Loader2 size={28} className="text-green-600 animate-spin" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen px-6 text-center bg-gray-50">
        <p className="text-gray-500 text-sm">{error ?? 'Something went wrong'}</p>
        <button
          onClick={() => window.location.reload()}
          className="mt-3 text-green-600 text-sm underline"
        >
          Retry
        </button>
      </div>
    );
  }

  const { job, customer } = data;
  const banner = STATUS_BANNER[job.status] ?? STATUS_BANNER.cancelled;
  const BannerIcon = banner.icon;
  const canComplete = job.status === 'escrow_held';
  const jobAddress = job.address ?? customer.address;

  return (
    <main className={`flex flex-col min-h-screen bg-gray-50 ${canComplete ? 'pb-28' : 'pb-10'}`}>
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
      <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-3 flex items-center gap-3">
        <button
          onClick={() => router.back()}
          className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100 transition-colors shrink-0"
          aria-label="Go back"
        >
          <ArrowLeft size={20} className="text-gray-700" />
        </button>
        <div className="min-w-0">
          <h1 className="text-base font-bold text-gray-900 leading-tight truncate">
            {customer.name}&apos;s job
          </h1>
          <p className="text-xs text-gray-400">{formatNaira(job.amount_kobo)}</p>
        </div>
      </div>

      {/* Status banner */}
      <div className={`flex items-center gap-2.5 px-5 py-4 ${banner.bg}`}>
        <BannerIcon size={18} className="shrink-0" />
        <p className="text-sm font-semibold">{banner.label}</p>
      </div>

      <div className="px-4 pt-4 space-y-3">
        {/* Customer card */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-4 pt-3.5 pb-1">
            <p className="text-xs text-gray-400 uppercase tracking-widest font-medium">Customer</p>
          </div>
          <div className="px-4 pb-4 space-y-3">
            <p className="text-lg font-bold text-gray-900">{customer.name}</p>

            {customer.phone && (
              <a
                href={`tel:${customer.phone}`}
                className="flex items-center gap-3 rounded-xl bg-green-50 border border-green-100 px-4 py-3 min-h-[52px]"
              >
                <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center shrink-0">
                  <Phone size={15} className="text-green-600" />
                </div>
                <div>
                  <p className="text-xs text-gray-400 leading-none mb-0.5">Tap to call</p>
                  <p className="text-sm font-semibold text-green-700">{customer.phone}</p>
                </div>
              </a>
            )}

            {jobAddress && (
              <div className="flex items-start gap-3 rounded-xl bg-gray-50 border border-gray-100 px-4 py-3">
                <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center shrink-0 mt-0.5">
                  <MapPin size={15} className="text-gray-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-gray-400 leading-none mb-0.5">Address</p>
                  <p className="text-sm text-gray-700 leading-snug">{jobAddress}</p>
                </div>
                <button
                  onClick={() => copyAddress(jobAddress)}
                  className="shrink-0 flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 min-h-[36px]"
                  aria-label="Copy address"
                >
                  {addressCopied ? (
                    <><Check size={12} className="text-green-600" /><span className="text-green-600">Copied</span></>
                  ) : (
                    <><Copy size={12} /><span>Copy</span></>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Job description */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
          <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-2">
            Job details
          </p>
          <p className="text-sm text-gray-800 leading-relaxed">{job.description}</p>
        </div>

        {/* Escrow amount */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
          <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-1">
            Payment
          </p>
          <p className="text-2xl font-bold text-gray-900">{formatNaira(job.amount_kobo)}</p>
          <p className="text-xs text-gray-400 mt-1">
            {job.status === 'completed'
              ? 'Released to your wallet'
              : 'Held in escrow — released when customer confirms'}
          </p>
        </div>

        {/* Customer rating — shown once job is completed */}
        {job.status === 'completed' && job.customer_rating !== null && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-4">
            <p className="text-xs text-gray-400 uppercase tracking-widest font-medium mb-3">
              Customer review
            </p>
            <div className="flex items-center gap-1 mb-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <Star
                  key={n}
                  size={20}
                  className={
                    n <= (job.customer_rating ?? 0)
                      ? 'text-amber-400 fill-amber-400'
                      : 'text-gray-200 fill-gray-200'
                  }
                />
              ))}
              <span className="ml-2 text-sm font-semibold text-gray-700">
                {job.customer_rating}/5
              </span>
            </div>
            {job.customer_comment && (
              <p className="text-sm text-gray-600 leading-relaxed italic">
                &ldquo;{job.customer_comment}&rdquo;
              </p>
            )}
          </div>
        )}


        {/* Waiting state message */}
        {job.status === 'awaiting_confirmation' && (
          <div className="rounded-xl bg-amber-50 border border-amber-100 px-4 py-4 flex items-start gap-3">
            <Clock size={18} className="text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-800">Waiting for confirmation</p>
              <p className="text-xs text-amber-600 mt-0.5">
                The customer has been notified. Once they confirm, funds will be released.
              </p>
            </div>
          </div>
        )}

        {/* Report a problem */}
        <button
          onClick={() => alert('Dispute reporting coming soon.')}
          className="w-full rounded-xl border border-gray-200 bg-white py-3.5 text-sm font-medium text-gray-500 hover:bg-gray-50 active:bg-gray-100 transition-colors min-h-[48px]"
        >
          Report a problem
        </button>
      </div>

      {/* Sticky mark-complete footer */}
      {canComplete && (
        <div className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-white border-t border-gray-100 shadow-lg px-4 py-4 z-40">
          {completeError && (
            <p className="text-xs text-red-600 text-center mb-2 px-1">{completeError}</p>
          )}
          <button
            onClick={handleMarkComplete}
            disabled={completing}
            className="w-full rounded-xl bg-green-600 py-4 text-sm font-semibold text-white hover:bg-green-700 active:scale-[0.98] transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[52px]"
          >
            {completing ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Marking complete…
              </>
            ) : (
              <>
                <CircleCheck size={16} />
                Mark job complete
              </>
            )}
          </button>
        </div>
      )}
    </main>
  );
}

export default function WorkerJobPage() {
  return (
    <Suspense>
      <WorkerJobContent />
    </Suspense>
  );
}
