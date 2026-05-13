'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { CircleCheck, Copy, Check, Briefcase, Star, TrendingUp } from 'lucide-react';

function WelcomeContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const account  = searchParams.get('account') ?? '';
  const name     = searchParams.get('name') ?? '';
  const workerId = searchParams.get('as') ?? '';

  const [bouncing, setBouncing] = useState(true);
  const [showRings, setShowRings] = useState(true);
  const [copied, setCopied] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setBouncing(false);
      setShowRings(false);
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  async function copyAccount() {
    try {
      await navigator.clipboard.writeText(account);
      setCopied(true);
      setToastVisible(true);
      setTimeout(() => {
        setCopied(false);
        setToastVisible(false);
      }, 2000);
    } catch {
      // clipboard unavailable outside HTTPS — silent fail
    }
  }

  const accountName = name ? `TOOLBELT — ${name.toUpperCase()}` : 'TOOLBELT';

  return (
    <main className="flex flex-col items-center min-h-screen bg-green-50 px-6 pt-14 pb-10 relative">
      {/* Checkmark */}
      <div className="relative flex items-center justify-center">
        {showRings && (
          <>
            <span className="absolute h-32 w-32 rounded-full bg-green-400 opacity-25 animate-ping" />
            <span
              className="absolute h-24 w-24 rounded-full bg-green-300 opacity-20 animate-ping"
              style={{ animationDelay: '0.25s' }}
            />
          </>
        )}
        <div className={`relative z-10 ${bouncing ? 'animate-bounce' : ''}`}>
          <CircleCheck className="text-green-500" size={72} strokeWidth={1.5} />
        </div>
      </div>

      {/* Heading */}
      <h1 className="mt-6 text-2xl font-bold text-gray-900 text-center">
        You&apos;re in. Customers can pay you now.
      </h1>

      {/* Account card */}
      <div className="mt-8 w-full rounded-2xl bg-white shadow-xl border border-gray-100 overflow-hidden">
        {/* Card header strip */}
        <div className="bg-green-600 px-5 py-3 flex items-center">
          <span className="text-sm font-bold text-white tracking-widest uppercase">GTBank</span>
          <span className="ml-auto text-xs font-medium text-green-100 tracking-wide">
            Virtual Account
          </span>
        </div>

        {/* Card body */}
        <div className="px-5 py-6 space-y-5">
          <div>
            <p className="text-xs text-gray-400 uppercase tracking-widest mb-1">Account name</p>
            <p className="text-sm font-semibold text-gray-800 tracking-wide">{accountName}</p>
          </div>

          <div>
            <p className="text-xs text-gray-400 uppercase tracking-widest mb-2">Account number</p>
            <div className="flex items-center justify-between gap-3">
              {account ? (
                <>
                  <span className="text-2xl font-mono font-bold text-gray-900 tracking-[0.15em]">
                    {account}
                  </span>
                  <button
                    onClick={copyAccount}
                    aria-label="Copy account number"
                    className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-medium text-gray-700 transition-all hover:bg-gray-100 active:scale-95 min-w-[90px] justify-center"
                  >
                    {copied ? (
                      <>
                        <Check size={14} className="text-green-600" />
                        <span className="text-green-600">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <span className="text-sm text-amber-600 font-medium">
                  Setting up your account — check back in a few minutes
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Feature bullets */}
      <div className="mt-5 w-full space-y-2">
        <div className="flex items-center gap-3 rounded-xl bg-white shadow-sm border border-green-100 px-4 py-3">
          <Briefcase size={16} className="text-green-600 shrink-0" />
          <p className="text-sm text-gray-700">Customers can book you by name</p>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-white shadow-sm border border-green-100 px-4 py-3">
          <Star size={16} className="text-green-600 shrink-0" />
          <p className="text-sm text-gray-700">Every job builds your trust score</p>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-white shadow-sm border border-green-100 px-4 py-3">
          <TrendingUp size={16} className="text-green-600 shrink-0" />
          <p className="text-sm text-gray-700">Unlock credit after 20 completed jobs</p>
        </div>
      </div>

      {/* Subtext */}
      <p className="mt-4 text-sm text-gray-500 text-center leading-relaxed">
        Share this account number with customers. Every payment builds your reputation and credit
        profile.
      </p>

      {/* CTA */}
      <button
        onClick={() => router.push(`/worker/dashboard${workerId ? `?as=${workerId}` : ''}`)}
        className="mt-8 w-full rounded-xl bg-green-600 py-4 text-base font-semibold text-white transition-colors hover:bg-green-700 active:scale-[0.98]"
      >
        Go to my dashboard
      </button>

      {/* Toast */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-gray-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg transition-all duration-300 ${
          toastVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <Check size={14} className="text-green-400" />
        Account number copied
      </div>
    </main>
  );
}

export default function WorkerWelcomePage() {
  return (
    <Suspense>
      <WelcomeContent />
    </Suspense>
  );
}
