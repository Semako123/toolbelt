'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  CheckCircle,
  XCircle,
  Circle,
  ChevronDown,
  ArrowLeft,
  TrendingUp,
  Sparkles,
  X,
} from 'lucide-react';
import { formatNaira } from '@/lib/utils';

interface ReasoningItem {
  factor: string;
  verdict: 'positive' | 'neutral' | 'negative';
  note: string;
}

interface LoanOption {
  term_months: number;
  principal_kobo: number;
  monthly_payment_kobo: number;
  total_interest_kobo: number;
  principal_display: string;
  monthly_payment_display: string;
  total_interest_display: string;
}

interface CreditOffer {
  eligible: boolean;
  max_loan_kobo: number;
  max_loan_display: string;
  monthly_rate_percent: number;
  reasoning: ReasoningItem[];
  loan_options: LoanOption[];
}

interface AIAssessment {
  verdict: 'excellent' | 'good' | 'fair' | 'poor';
  strengths: string[];
  risks: string[];
  behavioural_observations: string[];
  summary_for_worker: string;
}

interface ProfileData {
  worker_name: string;
  features: {
    jobs_completed: number;
  };
  credit_offer: CreditOffer;
}

const VERDICT_STYLES: Record<AIAssessment['verdict'], { bg: string; text: string; label: string }> = {
  excellent: { bg: 'bg-green-100', text: 'text-green-700', label: 'Excellent' },
  good: { bg: 'bg-blue-100', text: 'text-blue-700', label: 'Good' },
  fair: { bg: 'bg-amber-100', text: 'text-amber-700', label: 'Fair' },
  poor: { bg: 'bg-red-100', text: 'text-red-600', label: 'Poor' },
};

function VerdictIcon({ verdict }: { verdict: ReasoningItem['verdict'] }) {
  if (verdict === 'positive')
    return <CheckCircle size={20} className="text-green-500 shrink-0 mt-0.5" />;
  if (verdict === 'negative')
    return <XCircle size={20} className="text-red-400 shrink-0 mt-0.5" />;
  return <Circle size={20} className="text-gray-300 shrink-0 mt-0.5" />;
}

function LockedView({ jobsCompleted }: { jobsCompleted: number }) {
  const pct = Math.round((jobsCompleted / 20) * 100);
  return (
    <div className="flex flex-col items-center justify-center px-6 pt-16 pb-12 text-center">
      <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-5">
        <TrendingUp size={28} className="text-gray-400" />
      </div>
      <h2 className="text-xl font-bold text-gray-900 mb-2">Credit profile locked</h2>
      <p className="text-sm text-gray-500 mb-8 max-w-xs leading-relaxed">
        Complete 20 jobs to unlock your credit profile and qualify for equipment financing.
      </p>

      <div className="w-full bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-5">
        <div className="flex justify-between items-baseline mb-3">
          <span className="text-sm font-semibold text-gray-800">Jobs completed</span>
          <span className="text-sm font-bold text-gray-900">
            {jobsCompleted}
            <span className="text-gray-400 font-normal">/20</span>
          </span>
        </div>
        <div className="h-3 bg-gray-100 rounded-full overflow-hidden mb-2">
          <div
            className="h-full bg-green-500 rounded-full transition-all duration-700"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-xs text-gray-400 text-right">
          {20 - jobsCompleted} more job{20 - jobsCompleted !== 1 ? 's' : ''} to go
        </p>
      </div>

      <p className="text-xs text-gray-400 mt-6 leading-relaxed max-w-xs">
        Every job you complete on Toolbelt builds your credit history — no collateral, no bank
        statement needed.
      </p>
    </div>
  );
}

function ReasoningRow({ item }: { item: ReasoningItem }) {
  return (
    <div className="flex items-start gap-3 py-3.5 border-b border-gray-50 last:border-0">
      <VerdictIcon verdict={item.verdict} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-gray-900">{item.factor}</p>
        <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">{item.note}</p>
      </div>
    </div>
  );
}

function AIAssessmentSection({
  workerId,
}: {
  workerId: string;
}) {
  const [open, setOpen] = useState(true);
  const [data, setData] = useState<AIAssessment | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/credit/ai-assessment?worker_id=${workerId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setData(d.assessment);
      })
      .catch(() => {/* silently hide section on error */})
      .finally(() => setLoading(false));
  }, [workerId]);

  const verdict = data ? VERDICT_STYLES[data.verdict] : null;

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-gray-100 overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-5 py-4 min-h-[56px]"
      >
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="text-indigo-400" />
          <span className="text-sm font-semibold text-gray-900">AI behavioural assessment</span>
        </div>
        <ChevronDown
          size={18}
          className={`text-gray-400 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <div
        style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
        className="grid transition-[grid-template-rows] duration-300 ease-in-out"
      >
        <div className="overflow-hidden">
          <div className="px-5 pb-5 border-t border-gray-50">
            {loading ? (
              <div className="space-y-3 pt-4">
                <div className="h-4 bg-gray-100 rounded animate-pulse w-3/4" />
                <div className="h-4 bg-gray-100 rounded animate-pulse w-1/2" />
                <div className="h-4 bg-gray-100 rounded animate-pulse w-5/6" />
              </div>
            ) : !data ? (
              <p className="text-xs text-gray-400 pt-4">Assessment unavailable.</p>
            ) : (
              <div className="pt-4 space-y-4">
                {/* Verdict badge */}
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${verdict!.bg} ${verdict!.text}`}
                  >
                    <CheckCircle size={13} />
                    {verdict!.label}
                  </span>
                </div>

                {/* Strengths */}
                {data.strengths.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-2">
                      Strengths
                    </p>
                    <ul className="space-y-1.5">
                      {data.strengths.map((s, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-gray-700">
                          <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-green-500 shrink-0" />
                          {s}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Risks */}
                {data.risks.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-2">
                      Risks
                    </p>
                    <ul className="space-y-1.5">
                      {data.risks.map((r, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-gray-700">
                          <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />
                          {r}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Worker summary */}
                <div className="rounded-xl bg-green-50 border border-green-100 px-4 py-3">
                  <p className="text-sm text-green-800 leading-relaxed">
                    {data.summary_for_worker}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function LoanOptionCard({
  option,
  selected,
  onSelect,
  bestValue,
}: {
  option: LoanOption;
  selected: boolean;
  onSelect: () => void;
  bestValue: boolean;
}) {
  return (
    <button
      onClick={onSelect}
      className={`w-full text-left rounded-xl border-2 px-4 py-4 transition-all duration-150 relative ${
        selected
          ? 'border-green-500 bg-green-50'
          : 'border-gray-100 bg-white hover:border-gray-200'
      }`}
    >
      {bestValue && (
        <span className="absolute top-3 right-3 text-[10px] font-bold text-green-600 bg-green-100 px-2 py-0.5 rounded-full uppercase tracking-wide">
          Best value
        </span>
      )}
      {selected && !bestValue && (
        <CheckCircle size={16} className="absolute top-3 right-3 text-green-500" />
      )}
      {selected && bestValue && (
        <CheckCircle size={16} className="absolute top-3 right-14 text-green-500" />
      )}

      <div className="flex items-center justify-between pr-2">
        <div>
          <p className="text-xs text-gray-400 font-medium mb-0.5">
            {option.term_months} months
          </p>
          <p className="text-xl font-bold text-gray-900">{option.principal_display}</p>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold text-gray-700">{option.monthly_payment_display}/mo</p>
          <p className="text-xs text-gray-400 mt-0.5">{option.total_interest_display} interest</p>
        </div>
      </div>
    </button>
  );
}

function ApplyModal({ loanDisplay, onClose }: { loanDisplay: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center px-4 pb-8">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md bg-white rounded-3xl px-6 py-9 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 transition-colors"
        >
          <X size={16} />
        </button>

        <div className="flex items-center justify-center w-14 h-14 rounded-full bg-green-100 mx-auto mb-4">
          <CheckCircle size={28} className="text-green-600" />
        </div>

        <h3 className="text-lg font-bold text-gray-900 text-center mb-2">Application sent</h3>
        <p className="text-sm text-gray-500 text-center leading-relaxed mb-6">
          Your {loanDisplay} loan application has been submitted. A microfinance partner will contact
          you within 24 hours to complete the process.
        </p>

        <div className="rounded-xl bg-green-50 border border-green-100 px-4 py-3 text-xs text-green-700 text-center leading-relaxed">
          No collateral required. Your Toolbelt job history is your credit.
        </div>

        <button
          onClick={onClose}
          className="mt-8 w-full rounded-xl bg-gray-900 py-4 text-sm font-semibold text-white hover:bg-gray-800 active:scale-[0.98] transition-all min-h-[52px]"
        >
          Done
        </button>
      </div>
    </div>
  );
}

function EligibleView({
  offer,
  workerName,
  workerId,
}: {
  offer: CreditOffer;
  workerName: string;
  workerId: string;
}) {
  const [breakdownOpen, setBreakdownOpen] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [selectedLoanIdx, setSelectedLoanIdx] = useState(
    Math.max(0, (offer.loan_options?.length ?? 1) - 1) // default to longest term (largest loan)
  );

  const selectedLoan = offer.loan_options?.[selectedLoanIdx];

  function handleApply() {
    setApplying(true);
    setTimeout(() => {
      setApplying(false);
      setModalOpen(true);
    }, 1400);
  }

  return (
    <>
      {modalOpen && (
        <ApplyModal
          loanDisplay={selectedLoan?.principal_display ?? offer.max_loan_display}
          onClose={() => setModalOpen(false)}
        />
      )}

      <div className="space-y-4">
        {/* Hero card */}
        <div className="rounded-2xl bg-gradient-to-br from-green-800 via-green-700 to-emerald-600 px-6 py-6 shadow-lg">
          <p className="text-green-300 text-xs font-semibold uppercase tracking-widest mb-1">
            Credit available
          </p>
          <p className="text-4xl font-bold text-white mb-1">{offer.max_loan_display}</p>
          <p className="text-green-200 text-sm mb-5">
            from {offer.monthly_rate_percent}% monthly
          </p>

          <div className="pt-4 border-t border-white/10">
            <p className="text-green-200 text-xs">
              Offered to{' '}
              <span className="font-semibold text-white">{workerName}</span> based on verified job
              history
            </p>
          </div>
        </div>

        {/* How we calculated this */}
        <div className="rounded-2xl bg-white shadow-sm border border-gray-100 overflow-hidden">
          <button
            onClick={() => setBreakdownOpen((o) => !o)}
            className="w-full flex items-center justify-between px-5 py-4 min-h-[56px]"
          >
            <span className="text-sm font-semibold text-gray-900">How we calculated this</span>
            <ChevronDown
              size={18}
              className={`text-gray-400 transition-transform duration-300 ${breakdownOpen ? 'rotate-180' : ''}`}
            />
          </button>

          <div
            style={{ gridTemplateRows: breakdownOpen ? '1fr' : '0fr' }}
            className="grid transition-[grid-template-rows] duration-300 ease-in-out"
          >
            <div className="overflow-hidden">
              <div className="px-5 pb-2 border-t border-gray-50">
                {offer.reasoning.map((item, i) => (
                  <ReasoningRow key={i} item={item} />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* AI behavioural assessment */}
        <AIAssessmentSection workerId={workerId} />

        {/* Choose your loan */}
        {offer.loan_options && offer.loan_options.length > 0 && (
          <div className="rounded-2xl bg-white shadow-sm border border-gray-100 px-5 py-4">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-3">
              Choose your loan
            </p>
            <div className="space-y-2.5">
              {offer.loan_options.map((option, i) => (
                <LoanOptionCard
                  key={option.term_months}
                  option={option}
                  selected={selectedLoanIdx === i}
                  onSelect={() => setSelectedLoanIdx(i)}
                  bestValue={i === offer.loan_options.length - 1}
                />
              ))}
            </div>
          </div>
        )}

        {/* CTA */}
        <button
          onClick={handleApply}
          disabled={applying}
          className="w-full rounded-2xl bg-green-600 py-4 text-base font-bold text-white hover:bg-green-700 active:scale-[0.98] transition-all shadow-sm shadow-green-200 min-h-[56px] disabled:opacity-80"
        >
          {applying ? (
            <span className="flex items-center justify-center gap-2">
              <span className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              Submitting…
            </span>
          ) : (
            `Apply for ${selectedLoan?.principal_display ?? offer.max_loan_display}`
          )}
        </button>

        <p className="text-xs text-gray-400 text-center pb-2 leading-relaxed">
          Applying does not affect your trust score. A partner will reach out within 24 hours.
        </p>
      </div>
    </>
  );
}

function CreditContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const workerId = searchParams.get('as');

  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!workerId) {
      setError('No worker ID provided. Use ?as=<workerId> in the URL.');
      setLoading(false);
      return;
    }
    fetch(`/api/credit/profile?worker_id=${workerId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setData(d);
        else setError(d.error ?? 'Failed to load credit profile');
      })
      .catch(() => setError('Could not load credit profile. Check your connection.'))
      .finally(() => setLoading(false));
  }, [workerId]);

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

  const { credit_offer, features, worker_name } = data;

  return (
    <main className="flex flex-col min-h-screen bg-gray-50 pb-8">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-12 pb-4 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push(`/worker/dashboard?as=${workerId}`)}
            className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center text-gray-700 hover:bg-gray-200 transition-colors shrink-0"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <h1 className="text-base font-bold text-gray-900 leading-tight">Credit Profile</h1>
            <p className="text-xs text-gray-400">{worker_name}</p>
          </div>
        </div>
      </div>

      <div className="px-4 py-5">
        {credit_offer.eligible ? (
          <EligibleView offer={credit_offer} workerName={worker_name} workerId={workerId!} />
        ) : (
          <LockedView jobsCompleted={features.jobs_completed} />
        )}
      </div>
    </main>
  );
}

export default function WorkerCreditPage() {
  return (
    <Suspense>
      <CreditContent />
    </Suspense>
  );
}
