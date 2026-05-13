import Anthropic from '@anthropic-ai/sdk';
import { supabase } from '@/lib/supabase';

export type WorkerFeatures = {
  jobs_completed: number;
  total_volume_kobo: number;
  unique_customers: number;
  repeat_customer_rate: number; // 0-1
  dispute_rate: number; // 0-1
  volume_consistency: number; // 0-1, higher = more consistent
  avg_customer_rating: number; // 0-5
};

export type MonthlyEarnings = {
  monthly_30d: number;          // kobo earned in last 30 days
  monthly_90d_smoothed: number; // kobo: (last 90 days total) / 3
};

export type LoanOption = {
  term_months: number;
  principal_kobo: number;
  monthly_payment_kobo: number;
  total_interest_kobo: number;
};

export type CreditOffer = {
  eligible: boolean;
  max_loan_kobo: number; // = loan_options[2].principal_kobo; 0 if ineligible
  monthly_rate_percent: number;
  reasoning: { factor: string; verdict: 'positive' | 'neutral' | 'negative'; note: string }[];
  loan_options: LoanOption[]; // [3-month, 6-month, 12-month]; empty if ineligible
};

/**
 * Computes a worker's recent income from the transactions table.
 * Returns both a 30-day actual figure and a 90-day smoothed average.
 * The smoothed figure dampens income spikes/dips for more stable credit sizing.
 *
 * Reads: transactions WHERE worker_id = workerId AND type = 'payment_in' AND created_at >= 90 days ago
 *
 * @example
 * const earnings = await calculateMonthlyEarnings(workerId);
 * // { monthly_30d: 200000, monthly_90d_smoothed: 170000 } (kobo)
 */
export async function calculateMonthlyEarnings(workerId: string): Promise<MonthlyEarnings> {
  const now = new Date();
  const ago30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const ago90 = new Date(now.getTime() - 90 * 86_400_000).toISOString();

  const { data: rows } = await supabase
    .from('transactions')
    .select('settled_amount_kobo, created_at')
    .eq('worker_id', workerId)
    .eq('type', 'payment_in')
    .gte('created_at', ago90);

  const monthly_30d = (rows ?? [])
    .filter((r) => r.created_at >= ago30)
    .reduce((s, r) => s + r.settled_amount_kobo, 0);
  const total_90d = (rows ?? []).reduce((s, r) => s + r.settled_amount_kobo, 0);

  return { monthly_30d, monthly_90d_smoothed: Math.floor(total_90d / 3) };
}

/**
 * Derives the maximum monthly loan repayment a worker can afford.
 * Uses the higher of the 30-day or 90-day-smoothed figure, capped at `ratio` (default 30%).
 * This is the debt-service-coverage rule: a worker shouldn't commit more than 30% of
 * their smoothed income to loan repayment.
 *
 * @returns Maximum monthly repayment in kobo
 */
export function calculateAffordableRepayment(earnings: MonthlyEarnings, ratio = 0.3): number {
  const base = Math.max(earnings.monthly_30d, earnings.monthly_90d_smoothed);
  return Math.floor(base * ratio);
}

/**
 * Generates 3-month, 6-month, and 12-month loan options from a repayment ceiling.
 * Uses standard PMT (present-value-of-annuity) formula to back-solve for principal.
 * Each option is capped at capKobo (default ₦200,000).
 *
 * @param maxMonthlyRepayment - Max affordable monthly payment in kobo
 * @param monthlyRatePercent  - Monthly interest rate (e.g. 8 for 8%)
 * @param capKobo             - Maximum loan principal in kobo
 * @returns Array of three LoanOption objects [3mo, 6mo, 12mo]
 */
export function generateLoanOptions(
  maxMonthlyRepayment: number,
  monthlyRatePercent: number,
  capKobo = 20_000_000
): LoanOption[] {
  const r = monthlyRatePercent / 100;
  return [3, 6, 12].map((term) => {
    let principal = Math.floor(maxMonthlyRepayment * (1 - Math.pow(1 + r, -term)) / r);
    principal = Math.min(principal, capKobo);
    const monthly = Math.ceil((principal * r) / (1 - Math.pow(1 + r, -term)));
    const total_interest = Math.max(0, monthly * term - principal);
    return { term_months: term, principal_kobo: principal, monthly_payment_kobo: monthly, total_interest_kobo: total_interest };
  });
}

/**
 * Computes a credit offer from a worker's verified job history.
 *
 * Design principle: every factor is visible to the worker. The reasoning[] array
 * maps directly to UI chips so workers understand exactly what is helping or
 * hurting their rate — no black box.
 *
 * Eligibility gate: jobs_completed must be ≥ 20.
 * Base rate: 12% monthly. Rate adjustments (all additive, floor 6%):
 *   - unique_customers ≥ 20 → −2%
 *   - repeat_customer_rate > 0.3 → −2%
 *   - dispute_rate = 0 → −1%
 *   - volume_consistency > 0.7 → −1%
 *
 * Loan principal is 50% of total_volume_kobo, capped at ₦200,000 (20,000,000 kobo).
 * If maxMonthlyRepayment > 0 (cash-flow data available), PMT is sized to that ceiling.
 *
 * @param features             - Derived from completed jobs and transactions
 * @param maxMonthlyRepayment  - Max affordable monthly repayment in kobo (0 if unknown)
 * @returns CreditOffer with eligible flag, rate, reasoning[], and loan_options[3/6/12 month]
 *
 * @example
 * const offer = scoreCredit({
 *   jobs_completed: 22, unique_customers: 22, repeat_customer_rate: 0.35,
 *   dispute_rate: 0, volume_consistency: 0.8, avg_customer_rating: 4.8,
 *   total_volume_kobo: 34_000_000,
 * });
 * // offer.eligible === true, offer.monthly_rate_percent === 7
 */
export function scoreCredit(features: WorkerFeatures, maxMonthlyRepayment = 0): CreditOffer {
  const reasoning: CreditOffer['reasoning'] = [];

  if (features.jobs_completed < 20) {
    return {
      eligible: false,
      max_loan_kobo: 0,
      monthly_rate_percent: 0,
      reasoning: [
        {
          factor: 'Job history',
          verdict: 'negative',
          note: `${features.jobs_completed} of 20 required jobs completed`,
        },
      ],
      loan_options: [],
    };
  }

  let loanKobo = Math.floor(features.total_volume_kobo * 0.5);
  let rateAdjustment = 0;
  const baseRate = 12;

  if (features.unique_customers >= 20) {
    reasoning.push({
      factor: 'Customer diversity',
      verdict: 'positive',
      note: `${features.unique_customers} unique customers — low concentration risk`,
    });
    rateAdjustment -= 2;
  } else if (features.unique_customers < 10) {
    reasoning.push({
      factor: 'Customer diversity',
      verdict: 'negative',
      note: 'Concentrated customer base increases risk',
    });
    rateAdjustment += 2;
  }

  if (features.repeat_customer_rate > 0.3) {
    reasoning.push({
      factor: 'Repeat customers',
      verdict: 'positive',
      note: `${Math.round(features.repeat_customer_rate * 100)}% repeat rate — strong relationship signal`,
    });
    rateAdjustment -= 2;
  }

  if (features.dispute_rate === 0) {
    reasoning.push({
      factor: 'Disputes',
      verdict: 'positive',
      note: 'Zero disputes across all jobs',
    });
    rateAdjustment -= 1;
  } else if (features.dispute_rate > 0.05) {
    reasoning.push({
      factor: 'Disputes',
      verdict: 'negative',
      note: `${Math.round(features.dispute_rate * 100)}% dispute rate is elevated`,
    });
    rateAdjustment += 3;
  }

  if (features.volume_consistency > 0.7) {
    reasoning.push({
      factor: 'Income consistency',
      verdict: 'positive',
      note: 'Stable monthly volume — predictable cash flow',
    });
    rateAdjustment -= 1;
  }

  if (features.avg_customer_rating >= 4.5) {
    reasoning.push({
      factor: 'Customer ratings',
      verdict: 'positive',
      note: `${features.avg_customer_rating.toFixed(1)}/5.0 average rating`,
    });
  }

  const finalRate = Math.max(6, baseRate + rateAdjustment);
  const capKobo = Math.min(loanKobo, 20_000_000);

  // If no cash-flow data, derive a PMT from the rule-based 12-month cap
  const r = finalRate / 100;
  const pmt =
    maxMonthlyRepayment > 0
      ? maxMonthlyRepayment
      : Math.ceil((capKobo * r) / (1 - Math.pow(1 + r, -12)));

  const loan_options = generateLoanOptions(pmt, finalRate, capKobo);

  return {
    eligible: true,
    max_loan_kobo: loan_options[2].principal_kobo,
    monthly_rate_percent: finalRate,
    reasoning,
    loan_options,
  };
}

export type AITrustMultiplier = {
  multiplier: number;
  signal: 'boost' | 'neutral' | 'penalty';
  label: string;
  reason: string;
};

const AI_TRUST_NEUTRAL: AITrustMultiplier = {
  multiplier: 1.0,
  signal: 'neutral',
  label: 'AI: neutral',
  reason: 'No significant behavioural signal detected.',
};

/**
 * Uses Claude Haiku to derive a behavioural trust multiplier from customer feedback.
 *
 * Called on every job completion. Reads the last 10 ratings + comments and asks
 * the model to detect signals that the rule-based score can't see: comment warmth,
 * specificity, rating trend direction, hidden red flags in positive-sounding text.
 *
 * The multiplier is clamped to [0.85, 1.15] — a ±15% influence ceiling. This prevents
 * a worker from gaming the score by having friends write effusive comments, and prevents
 * a disgruntled customer from disproportionately damaging a strong rating history.
 *
 * Fallback: returns AI_TRUST_NEUTRAL (multiplier=1.0, signal='neutral') when:
 *   - ANTHROPIC_API_KEY is not set
 *   - recent_feedback is empty
 *   - Claude throws or returns no tool_use block
 *
 * @example
 * const result = await getAITrustMultiplier({
 *   jobs_completed: 12,
 *   recent_feedback: [{ rating: 5, comment: 'Fixed it perfectly, very professional' }],
 *   repeat_customer_rate: 0.2, dispute_rate: 0,
 * });
 * // { multiplier: 1.08, signal: 'boost', label: '+8% AI boost', reason: '...' }
 */
export async function getAITrustMultiplier(data: {
  jobs_completed: number;
  recent_feedback: Array<{ rating: number; comment: string | null }>;
  repeat_customer_rate: number;
  dispute_rate: number;
}): Promise<AITrustMultiplier> {
  if (!process.env.ANTHROPIC_API_KEY) return AI_TRUST_NEUTRAL;
  if (data.recent_feedback.length === 0) return AI_TRUST_NEUTRAL;

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const feedbackLines = data.recent_feedback
      .slice(0, 10)
      .map((f, i) => `  ${i + 1}. ${f.rating}/5${f.comment ? ` — "${f.comment}"` : ''}`)
      .join('\n');

    const msg = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 200,
      tools: [
        {
          name: 'set_multiplier',
          description: 'Set the AI trust score multiplier based on behavioural signals',
          input_schema: {
            type: 'object' as const,
            properties: {
              multiplier: {
                type: 'number',
                description: 'Float between 0.85 and 1.15. Use 1.0 for neutral/insufficient data.',
              },
              signal: {
                type: 'string',
                enum: ['boost', 'neutral', 'penalty'],
              },
              reason: {
                type: 'string',
                description: 'One concise sentence (max 120 chars) describing the key signal observed.',
              },
            },
            required: ['multiplier', 'signal', 'reason'],
          },
        },
      ],
      tool_choice: { type: 'tool', name: 'set_multiplier' },
      messages: [
        {
          role: 'user',
          content: `Analyse these behavioural signals for a Nigerian tradesperson. Set a trust score multiplier (0.85–1.15; 1.0 = neutral).

Jobs completed: ${data.jobs_completed} | Repeat rate: ${Math.round(data.repeat_customer_rate * 100)}% | Disputes: ${Math.round(data.dispute_rate * 100)}%

Recent feedback (index 0 = newest):
${feedbackLines}

Weigh: comment warmth and specificity, rating trend over time, whether customers volunteer detailed praise, any red flags hidden in comments.`,
        },
      ],
    });

    const toolBlock = msg.content.find((b) => b.type === 'tool_use');
    if (!toolBlock || toolBlock.type !== 'tool_use') return AI_TRUST_NEUTRAL;

    const raw = toolBlock.input as { multiplier?: unknown; signal?: unknown; reason?: unknown };
    const multiplier = Math.min(1.15, Math.max(0.85, Number(raw.multiplier) || 1.0));
    const validSignals = ['boost', 'neutral', 'penalty'] as const;
    const signal = validSignals.includes(raw.signal as (typeof validSignals)[number])
      ? (raw.signal as (typeof validSignals)[number])
      : 'neutral';
    const reason =
      typeof raw.reason === 'string' ? raw.reason.slice(0, 150) : '';

    const pct = Math.abs(Math.round((multiplier - 1) * 100));
    const label =
      signal === 'boost'
        ? `+${pct}% AI boost`
        : signal === 'penalty'
          ? `-${pct}% AI flag`
          : 'AI: neutral';

    console.log(`[AI-TRUST] multiplier=${multiplier} signal=${signal} reason="${reason}"`);
    return { multiplier, signal, label, reason };
  } catch (err) {
    console.error('[AI-TRUST] Error:', err);
    return AI_TRUST_NEUTRAL;
  }
}

/**
 * Recomputes a worker's trust score (0–5) from recent ratings.
 *
 * Uses a harmonic-weighted average: the most recent rating has weight 1, the next 1/2,
 * then 1/3, etc. Older ratings decay but are not ignored. Two bonuses are added:
 *   - Volume boost: min(0.3, jobs_completed/100) — more jobs → more credibility
 *   - Repeat boost: repeat_customer_rate × 0.5 — repeat customers signal consistent quality
 *
 * This result is then multiplied by the AI trust multiplier (from getAITrustMultiplier)
 * in the confirm route before being written to workers.trust_score.
 *
 * @param worker        - Subset of worker stats (jobs_completed, repeat_customer_rate)
 * @param recentRatings - Array of rating integers (1–5), newest first, max 10
 * @returns Trust score float in [0, 5]
 */
export function recalculateTrustScore(
  worker: Pick<WorkerFeatures, 'jobs_completed' | 'repeat_customer_rate'>,
  recentRatings: number[]
): number {
  if (worker.jobs_completed === 0 || recentRatings.length === 0) return 0;

  const weighted = recentRatings.reduce((sum, rating, idx) => {
    const weight = 1 / (idx + 1);
    return sum + rating * weight;
  }, 0);
  const totalWeight = recentRatings.reduce((sum, _, idx) => sum + 1 / (idx + 1), 0);
  const baseRating = weighted / totalWeight;

  const volumeBoost = Math.min(0.3, worker.jobs_completed / 100);
  const repeatBoost = worker.repeat_customer_rate * 0.5;

  return Math.min(5, baseRating + volumeBoost + repeatBoost);
}
