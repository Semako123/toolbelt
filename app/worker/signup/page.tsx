'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { Phone, User, CreditCard, Calendar, MapPin, Loader2 } from 'lucide-react';

const TRADES = [
  { label: 'Plumber', value: 'plumber' },
  { label: 'Electrician', value: 'electrician' },
  { label: 'Painter', value: 'painter' },
  { label: 'AC Tech', value: 'ac_tech' },
  { label: 'Other…', value: 'other' },
];

const SignupSchema = z.object({
  phone: z.string().regex(/^[789]\d{9}$/, 'Enter a valid 10-digit Nigerian mobile number'),
  firstName: z.string().min(1, 'Enter your first name').max(50),
  lastName: z.string().min(1, 'Enter your last name').max(50),
  trade: z.string().min(2, 'Select or enter your trade').max(50),
  bvn: z.string().regex(/^\d{11}$/, 'BVN must be exactly 11 digits'),
  dob: z
    .string()
    .min(1, 'Date of birth is required')
    .refine((d) => d && new Date(d) < new Date(), 'Date of birth must be in the past'),
  gender: z.enum(['male', 'female'], { message: 'Select your gender' }),
  address: z.string().min(5, 'Enter your address').max(200),
});

function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) return digits;
  if (digits.length === 10 && /^[789]/.test(digits)) return `0${digits}`;
  return digits;
}

export default function WorkerSignupPage() {
  const router = useRouter();
  const [fields, setFields] = useState({
    phone: '',
    firstName: '',
    lastName: '',
    trade: 'plumber',
    bvn: '',
    dob: '',
    gender: '',
    address: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [customTrade, setCustomTrade] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function set(key: string, value: string) {
    setFields((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError('');

    const resolvedTrade = fields.trade === 'other' ? customTrade.trim() : fields.trade;
    const result = SignupSchema.safeParse({
      ...fields,
      trade: resolvedTrade,
      phone: fields.phone.replace(/\D/g, ''),
    });

    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.issues.forEach((i) => {
        if (i.path[0]) errs[i.path[0] as string] = i.message;
      });
      setErrors(errs);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/worker/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalisePhone(fields.phone),
          firstName: fields.firstName.trim(),
          lastName: fields.lastName.trim(),
          trade: resolvedTrade,
          bvn: fields.bvn,
          dob: fields.dob,
          gender: fields.gender,
          address: fields.address.trim(),
        }),
      });

      const data = await res.json();

      if (res.status === 409) {
        setServerError('An account already exists with this number. Sign in instead.');
        return;
      }

      if (!data.success) {
        if (data.code === 'SQUAD_ERROR') {
          const msg = String(data.squad_error ?? '').toLowerCase();
          if (msg.includes('424') || msg.includes('bvn')) {
            setServerError("We couldn't verify your BVN. Please check the details match your bank records.");
          } else {
            setServerError("Couldn't create your account right now. Try again in a moment.");
          }
        } else {
          setServerError(data.error ?? 'Something went wrong. Please try again.');
        }
        return;
      }

      const account = data.virtual_account_number ?? '';
      const fullName = `${fields.firstName.trim()} ${fields.lastName.trim()}`;
      try {
        localStorage.setItem('toolbelt_persona', JSON.stringify({ id: data.user_id, name: fullName, role: 'worker' }));
      } catch { /* ignore */ }
      router.push(
        `/worker/welcome?account=${encodeURIComponent(account)}&name=${encodeURIComponent(fullName)}&as=${data.user_id}`
      );
    } catch {
      setServerError('Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass =
    'w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm focus:border-green-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-green-500 transition-colors';
  const labelClass = 'block text-sm font-medium text-gray-700 mb-1';
  const errorClass = 'mt-1 text-xs text-red-600';

  return (
    <main className="flex flex-col min-h-screen bg-gray-50">
      <div className="bg-green-700 px-6 pt-12 pb-6">
        <p className="text-green-300 text-xs font-semibold uppercase tracking-widest mb-1">Toolbelt</p>
        <h1 className="text-2xl font-bold text-white leading-snug">
          Start receiving jobs.<br />
          Build your reputation.<br />
          Unlock credit.
        </h1>
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex-1 px-6 pb-10 space-y-5">
        {/* Phone */}
        <div>
          <label className={labelClass}>Phone number</label>
          <div className="flex">
            <span className="flex items-center gap-1.5 rounded-l-xl border border-r-0 border-gray-200 bg-gray-100 px-3 text-sm text-gray-500 select-none">
              <Phone size={14} className="text-gray-400" />
              +234
            </span>
            <input
              type="tel"
              inputMode="numeric"
              placeholder="8012345678"
              maxLength={11}
              value={fields.phone}
              onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))}
              className={`flex-1 rounded-r-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm focus:border-green-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-green-500 transition-colors ${errors.phone ? 'border-red-400' : ''}`}
            />
          </div>
          {errors.phone && <p className={errorClass}>{errors.phone}</p>}
        </div>

        {/* Name */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>
              <span className="inline-flex items-center gap-1.5">
                <User size={14} className="text-gray-400" />
                First name
              </span>
            </label>
            <input
              type="text"
              placeholder="Tunde"
              value={fields.firstName}
              onChange={(e) => set('firstName', e.target.value)}
              className={`${inputClass} ${errors.firstName ? 'border-red-400' : ''}`}
            />
            {errors.firstName && <p className={errorClass}>{errors.firstName}</p>}
          </div>
          <div>
            <label className={labelClass}>
              <span className="inline-flex items-center gap-1.5">
                <User size={14} className="text-gray-400" />
                Last name
              </span>
            </label>
            <input
              type="text"
              placeholder="Adebayo"
              value={fields.lastName}
              onChange={(e) => set('lastName', e.target.value)}
              className={`${inputClass} ${errors.lastName ? 'border-red-400' : ''}`}
            />
            {errors.lastName && <p className={errorClass}>{errors.lastName}</p>}
          </div>
        </div>

        {/* Trade */}
        <div>
          <label className={labelClass}>Trade</label>
          <select
            value={fields.trade}
            onChange={(e) => { set('trade', e.target.value); setCustomTrade(''); }}
            className={inputClass}
          >
            {TRADES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {fields.trade === 'other' && (
            <input
              type="text"
              placeholder="e.g. Carpenter, Welder, Tiler…"
              value={customTrade}
              onChange={(e) => { setCustomTrade(e.target.value); setErrors((prev) => ({ ...prev, trade: '' })); }}
              className={`${inputClass} mt-2 ${errors.trade ? 'border-red-400' : ''}`}
            />
          )}
          {errors.trade && <p className={errorClass}>{errors.trade}</p>}
        </div>

        {/* BVN */}
        <div>
          <label className={labelClass}>
            <span className="inline-flex items-center gap-1.5">
              <CreditCard size={14} className="text-gray-400" />
              BVN
            </span>
          </label>
          <input
            type="text"
            inputMode="numeric"
            placeholder="12345678901"
            maxLength={11}
            value={fields.bvn}
            onChange={(e) => set('bvn', e.target.value.replace(/\D/g, ''))}
            className={`${inputClass} ${errors.bvn ? 'border-red-400' : ''}`}
          />
          <p className="mt-1 text-xs text-gray-400">
            Required to receive payments. We use this only to verify your identity.
          </p>
          {errors.bvn && <p className={errorClass}>{errors.bvn}</p>}
        </div>

        {/* Date of birth */}
        <div>
          <label className={labelClass}>
            <span className="inline-flex items-center gap-1.5">
              <Calendar size={14} className="text-gray-400" />
              Date of birth
            </span>
          </label>
          <input
            type="date"
            max={new Date().toISOString().split('T')[0]}
            value={fields.dob}
            onChange={(e) => set('dob', e.target.value)}
            className={`${inputClass} ${errors.dob ? 'border-red-400' : ''}`}
          />
          {errors.dob && <p className={errorClass}>{errors.dob}</p>}
        </div>

        {/* Gender */}
        <div>
          <label className={labelClass}>Gender</label>
          <div className="flex gap-6 mt-1">
            {(['male', 'female'] as const).map((g) => (
              <label key={g} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="gender"
                  value={g}
                  checked={fields.gender === g}
                  onChange={() => set('gender', g)}
                  className="accent-green-600 w-4 h-4"
                />
                <span className="text-sm text-gray-700 capitalize">{g}</span>
              </label>
            ))}
          </div>
          {errors.gender && <p className={errorClass}>{errors.gender}</p>}
        </div>

        {/* Address */}
        <div>
          <label className={labelClass}>
            <span className="inline-flex items-center gap-1.5">
              <MapPin size={14} className="text-gray-400" />
              Address
            </span>
          </label>
          <input
            type="text"
            placeholder="22 Herbert Macaulay Way, Yaba, Lagos"
            value={fields.address}
            onChange={(e) => set('address', e.target.value)}
            className={`${inputClass} ${errors.address ? 'border-red-400' : ''}`}
          />
          {errors.address && <p className={errorClass}>{errors.address}</p>}
        </div>

        {/* Server error */}
        {serverError && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {serverError}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-green-600 py-4 text-base font-semibold text-white transition-colors hover:bg-green-700 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[56px]"
        >
          {submitting ? (
            <>
              <Loader2 size={18} className="animate-spin" />
              Creating your account…
            </>
          ) : (
            'Create my account'
          )}
        </button>
      </form>
    </main>
  );
}
