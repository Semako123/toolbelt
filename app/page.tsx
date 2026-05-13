'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Wrench, Shield, TrendingUp, ArrowRight, ChevronRight } from 'lucide-react';

interface Persona {
  id: string;
  name: string;
  role: 'worker' | 'customer' | 'both';
  trade: string | null;
}

interface StoredPersona {
  id: string;
  name: string;
  role: 'worker' | 'customer' | 'both';
}

const STORAGE_KEY = 'toolbelt_persona';

const AVATAR_COLORS = ['bg-green-500', 'bg-blue-500', 'bg-purple-500', 'bg-orange-500'];
function avatarColor(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}
function initials(name: string): string {
  return name.split(' ').slice(0, 2).map((w) => w[0] ?? '').join('').toUpperCase();
}
function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

export default function HomePage() {
  const router = useRouter();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [stored, setStored] = useState<StoredPersona | null>(null);
  const [loading, setLoading] = useState(true);
  const [selecting, setSelecting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // Check localStorage for existing persona
    let found: StoredPersona | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw) as StoredPersona;
        if (p?.id && p?.role) found = p;
      }
    } catch { /* ignore */ }

    if (found) {
      setStored(found);
      if (found.role === 'customer' || found.role === 'both') {
        setLoading(false); // show customer home immediately without waiting
      }
    }

    // Always fetch persona list so the picker is ready when the user switches
    fetch('/api/demo/personas')
      .then((r) => r.json())
      .then((d) => { if (!cancelled && d.personas) setPersonas(d.personas); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, []);

  function selectPersona(p: Persona) {
    const s: StoredPersona = { id: p.id, name: p.name, role: p.role };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* ignore */ }

    if (p.role === 'worker') {
      router.push(`/worker/dashboard?as=${p.id}`);
    } else {
      setSelecting(true);
      setStored(s);
      setSelecting(false);
    }
  }

  function switchPersona() {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    setStored(null);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-600" />
      </div>
    );
  }

  return (
    <main className="flex flex-col min-h-screen bg-gray-50">
      {/* Hero */}
      <div className="bg-green-700 px-5 pt-14 pb-10">
        <div className="flex items-center gap-2 mb-6">
          <div className="w-8 h-8 bg-white rounded-lg flex items-center justify-center">
            <Wrench size={16} className="text-green-700" />
          </div>
          <span className="text-white font-bold text-lg tracking-tight">Toolbelt</span>
        </div>
        <h1 className="text-3xl font-bold text-white leading-tight mb-3">
          Work verified.<br />
          Get paid.<br />
          Build credit.
        </h1>
        <p className="text-green-200 text-sm leading-relaxed">
          The platform for Lagos tradespeople — trusted by customers, backed by data.
        </p>
      </div>

      {(stored && stored.role !== 'worker') ? (
        /* ── Customer home ──────────────────────────────────────── */
        <div className="flex flex-col flex-1 px-5 py-6">
          {/* Who you are */}
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-full ${avatarColor(stored.name)} flex items-center justify-center`}
              >
                <span className="text-white text-xs font-bold">{initials(stored.name)}</span>
              </div>
              <div>
                <p className="text-sm font-semibold text-gray-900">{stored.name}</p>
                <p className="text-xs text-gray-400">Customer</p>
              </div>
            </div>
            <button
              onClick={switchPersona}
              className="text-xs text-gray-400 hover:text-gray-600 px-3 py-1.5 rounded-lg border border-gray-200 bg-white"
            >
              Switch
            </button>
          </div>

          {/* Main CTA */}
          <button
            onClick={() => router.push(`/find?as=${stored.id}`)}
            className="w-full rounded-2xl bg-green-600 py-5 text-base font-bold text-white hover:bg-green-700 active:scale-[0.98] transition-all flex items-center justify-center gap-2 min-h-[64px] shadow-sm"
          >
            Find a Tradesperson
            <ArrowRight size={20} />
          </button>

          <p className="text-center text-xs text-gray-400 mt-3">
            Plumbers, electricians, painters &amp; more
          </p>

          {/* Feature cards */}
          <div className="mt-8 space-y-3">
            {[
              { Icon: Shield, title: 'Verified workers', desc: 'Rated by real customers after every job.' },
              { Icon: TrendingUp, title: 'Escrow payments', desc: 'Money held safely — released only when you confirm the job is done.' },
            ].map(({ Icon, title, desc }) => (
              <div
                key={title}
                className="flex items-start gap-4 rounded-2xl bg-white shadow-sm border border-gray-100 px-4 py-4"
              >
                <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
                  <Icon size={20} className="text-green-600" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-900">{title}</p>
                  <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* ── First visit / persona picker ───────────────────────── */
        <>
          {/* Feature highlights */}
          <div className="px-5 pt-8 space-y-3">
            {[
              { Icon: Shield, title: 'Verified workers', desc: 'Every tradesperson is background-checked and rated by real customers.' },
              { Icon: TrendingUp, title: 'Build your credit', desc: 'Workers earn a credit profile from their job history — no bank required.' },
              { Icon: Wrench, title: 'Escrow payments', desc: 'Money held safely until the job is done — zero risk for both sides.' },
            ].map(({ Icon, title, desc }) => (
              <div
                key={title}
                className="flex items-start gap-4 rounded-2xl bg-white shadow-sm border border-gray-100 px-4 py-4"
              >
                <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
                  <Icon size={20} className="text-green-600" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-900">{title}</p>
                  <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{desc}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Demo persona picker */}
          <div className="px-5 pb-10 mt-8">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-3">
              Try the demo — pick who you are
            </p>

            {/* Continue shortcut — shown when a worker persona is already stored */}
            {stored?.role === 'worker' && (
              <button
                onClick={() => router.push(`/worker/dashboard?as=${stored.id}`)}
                className="w-full flex items-center gap-3 rounded-2xl bg-green-600 px-4 py-3.5 text-left mb-3 hover:bg-green-700 active:scale-[0.98] transition-all min-h-[60px] shadow-sm"
              >
                <div
                  className={`w-10 h-10 rounded-full ${avatarColor(stored.name)} flex items-center justify-center shrink-0 ring-2 ring-white/40`}
                >
                  <span className="text-white text-sm font-bold">{initials(stored.name)}</span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-white">{stored.name}</p>
                  <p className="text-xs text-green-200">Continue where you left off</p>
                </div>
                <ArrowRight size={16} className="text-green-200 shrink-0" />
              </button>
            )}

            <div className="space-y-2">
              {personas.map((p) => {
                const isCurrent = stored?.id === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => selectPersona(p)}
                    disabled={selecting}
                    className={`w-full flex items-center gap-3 rounded-2xl bg-white shadow-sm border px-4 py-3.5 text-left hover:border-green-300 hover:shadow-md active:scale-[0.98] transition-all min-h-[60px] disabled:opacity-60 ${
                      isCurrent ? 'border-green-200 bg-green-50' : 'border-gray-100'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full ${avatarColor(p.name)} flex items-center justify-center shrink-0`}
                    >
                      <span className="text-white text-sm font-bold">{initials(p.name)}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-900">{p.name}</p>
                      <p className="text-xs text-gray-400">
                        {p.role === 'customer' ? 'Customer' : p.trade ? capitalise(p.trade) : 'Worker'}
                      </p>
                    </div>
                    {isCurrent ? (
                      <span className="text-[10px] font-bold text-green-600 bg-green-100 px-2 py-0.5 rounded-full uppercase tracking-wide shrink-0">
                        Current
                      </span>
                    ) : (
                      <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
