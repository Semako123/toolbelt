'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Star, MapPin, ArrowLeft, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { formatNaira } from '@/lib/utils';

// ─── Types ─────────────────────────────────────────────────────────────────────

type WorkerData = {
  user_id: string;
  trade: string;
  trust_score: number;
  jobs_completed: number;
  users: {
    id: string;
    name: string;
    address: string | null;
    tier: number;
  };
};

type CreateJobResponse = {
  success?: boolean;
  job_id?: string;
  customer_id?: string;
  error?: string;
  issues?: { message: string }[];
};

// ─── Constants ─────────────────────────────────────────────────────────────────

const STARTING_RATE_NAIRA: Record<string, number> = {
  plumber: 5000,
  electrician: 3000,
  painter: 8000,
  ac_tech: 6000,
};

// ─── Helpers ───────────────────────────────────────────────────────────────────

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

function extractArea(address: string | null): string {
  if (!address) return 'Lagos';
  const parts = address.split(',').map((p) => p.trim());
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

function initials(name: string): string {
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}

// ─── Field wrapper ─────────────────────────────────────────────────────────────

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-500 mb-1.5">{label}</label>
      {children}
      {error ? (
        <p className="text-xs text-red-500 mt-1">{error}</p>
      ) : hint ? (
        <p className="text-xs text-gray-400 mt-1">{hint}</p>
      ) : null}
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────

export default function BookWorkerPage() {
  const { workerId } = useParams<{ workerId: string }>();
  const router = useRouter();

  const [worker, setWorker] = useState<WorkerData | null>(null);
  const [loadingWorker, setLoadingWorker] = useState(true);
  const [workerError, setWorkerError] = useState('');

  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [priceNaira, setPriceNaira] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');

  // ── Fetch worker ────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!workerId) return;
    fetch(`/api/workers/${workerId}`)
      .then((r) => r.json())
      .then((data: { worker?: WorkerData; error?: string }) => {
        if (data.worker) {
          setWorker(data.worker);
          const rate = STARTING_RATE_NAIRA[data.worker.trade] ?? 5000;
          setPriceNaira(String(rate));
        } else {
          setWorkerError(data.error ?? 'Worker not found');
        }
      })
      .catch(() => setWorkerError('Failed to load worker details'))
      .finally(() => setLoadingWorker(false));
  }, [workerId]);

  // ── Validation ──────────────────────────────────────────────────────────────

  function validate(): boolean {
    const e: Record<string, string> = {};

    if (description.trim().length < 5)
      e.description = 'Please describe the job (at least 5 characters)';

    const price = parseInt(priceNaira, 10);
    if (isNaN(price) || price < 10)
      e.price = 'Please enter a valid amount (minimum ₦10)';

    if (customerName.trim().length < 2)
      e.customerName = 'Please enter your full name';

    if (!/^0[789][01]\d{8}$/.test(customerPhone.trim()))
      e.customerPhone = 'Enter a valid Nigerian phone number (e.g. 08012345678)';

    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  // ── Submit ──────────────────────────────────────────────────────────────────

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate() || !worker) return;

    setSubmitting(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/jobs/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          worker_id: workerId,
          description: description.trim(),
          address: address.trim() || undefined,
          amount_kobo: parseInt(priceNaira, 10) * 100,
          customer_phone: customerPhone.trim(),
          customer_name: customerName.trim(),
        }),
      });

      const data = (await res.json()) as CreateJobResponse;

      if (!res.ok || !data.success) {
        setSubmitError(data.error ?? 'Something went wrong. Please try again.');
        return;
      }

      router.push(`/customer/pay/${data.job_id}?as=${data.customer_id}`);
    } catch {
      setSubmitError('Network error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  // ── Loading / error states ──────────────────────────────────────────────────

  if (loadingWorker) {
    return (
      <main className="flex items-center justify-center min-h-screen bg-gray-50">
        <Loader2 size={28} className="text-green-600 animate-spin" />
      </main>
    );
  }

  if (workerError || !worker) {
    return (
      <main className="flex flex-col items-center justify-center min-h-screen bg-gray-50 px-4 text-center">
        <p className="text-gray-600 mb-4">{workerError || 'Worker not found.'}</p>
        <Link href="/find" className="text-green-600 text-sm underline">
          Back to search
        </Link>
      </main>
    );
  }

  const area = extractArea(worker.users.address);
  const startingRateKobo = (STARTING_RATE_NAIRA[worker.trade] ?? 5000) * 100;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <main className="flex flex-col min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-5 pb-4">
        <Link
          href="/find"
          className="inline-flex items-center gap-1.5 text-sm text-gray-500 mb-3 -ml-0.5"
        >
          <ArrowLeft size={16} />
          Back to search
        </Link>
        <h1 className="text-lg font-bold text-gray-900">Book a worker</h1>
      </div>

      <div className="px-4 pt-4 pb-10 space-y-4">

        {/* Worker summary card */}
        <div className="bg-white rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="flex-shrink-0 w-12 h-12 rounded-full bg-green-600 flex items-center justify-center">
            <span className="text-white text-sm font-bold tracking-wide">
              {initials(worker.users.name)}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-gray-900 text-sm">{worker.users.name}</p>
            <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
              <span>{capitalise(worker.trade)}</span>
              <span className="text-gray-300">·</span>
              <MapPin size={10} className="text-gray-400 flex-shrink-0" />
              <span className="truncate">{area}</span>
            </p>
          </div>
          <div className="flex-shrink-0 text-right">
            <div className="flex items-center gap-1 justify-end">
              <Star size={13} className="fill-amber-400 text-amber-400" />
              <span className="text-sm font-semibold text-gray-900">
                {worker.trust_score.toFixed(1)}
              </span>
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              From {formatNaira(startingRateKobo)}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>

          {/* Job details section */}
          <div className="bg-white rounded-2xl p-4 shadow-sm space-y-4">
            <h2 className="font-semibold text-gray-900 text-sm">Job details</h2>

            <Field
              label="What needs to be done?"
              error={fieldErrors.description}
            >
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Fix leaking kitchen pipe, install new bathroom tap..."
                rows={3}
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm resize-none focus:outline-none focus:ring-1 transition-colors ${
                  fieldErrors.description
                    ? 'border-red-400 focus:border-red-400 focus:ring-red-400'
                    : 'border-gray-200 focus:border-green-500 focus:ring-green-500'
                }`}
              />
            </Field>

            <Field
              label="Job address (optional)"
              error={fieldErrors.address}
            >
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. 12 Bankole Street, Yaba, Lagos"
                className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500 transition-colors"
              />
            </Field>

            <Field
              label="Proposed price"
              hint="The worker may negotiate before starting."
              error={fieldErrors.price}
            >
              <div
                className={`flex items-center rounded-xl border overflow-hidden ${
                  fieldErrors.price ? 'border-red-400' : 'border-gray-200'
                }`}
              >
                <span className="bg-gray-50 border-r border-gray-200 px-3.5 py-2.5 text-sm text-gray-500 select-none">
                  ₦
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  value={priceNaira}
                  onChange={(e) => setPriceNaira(e.target.value)}
                  placeholder="5000"
                  min="10"
                  className="flex-1 px-3.5 py-2.5 text-sm focus:outline-none bg-transparent"
                />
              </div>
            </Field>
          </div>

          {/* Customer details section */}
          <div className="bg-white rounded-2xl p-4 shadow-sm space-y-4">
            <h2 className="font-semibold text-gray-900 text-sm">Your details</h2>

            <Field label="Full name" error={fieldErrors.customerName}>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Kemi Johnson"
                autoComplete="name"
                className={`w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-1 transition-colors ${
                  fieldErrors.customerName
                    ? 'border-red-400 focus:border-red-400 focus:ring-red-400'
                    : 'border-gray-200 focus:border-green-500 focus:ring-green-500'
                }`}
              />
            </Field>

            <Field
              label="Phone number"
              hint="We'll use this to keep you updated on the job."
              error={fieldErrors.customerPhone}
            >
              <div
                className={`flex items-center rounded-xl border overflow-hidden ${
                  fieldErrors.customerPhone ? 'border-red-400' : 'border-gray-200'
                }`}
              >
                <span className="bg-gray-50 border-r border-gray-200 px-3.5 py-2.5 text-sm text-gray-500 select-none">
                  +234
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="08012345678"
                  autoComplete="tel"
                  className="flex-1 px-3.5 py-2.5 text-sm focus:outline-none bg-transparent"
                />
              </div>
            </Field>
          </div>

          {/* Submit error banner */}
          {submitError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3">
              <p className="text-sm text-red-700">{submitError}</p>
            </div>
          )}

          {/* Submit button */}
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-green-600 py-4 text-base font-semibold text-white hover:bg-green-700 active:bg-green-800 transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[56px]"
          >
            {submitting ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                Creating job…
              </>
            ) : (
              'Confirm and proceed to payment'
            )}
          </button>
        </form>
      </div>
    </main>
  );
}
