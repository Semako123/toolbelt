import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { formatNaira } from '@/lib/utils';

const AIAssessmentSchema = z.object({
  verdict: z.enum(['excellent', 'good', 'fair', 'poor']),
  strengths: z.array(z.string()),
  risks: z.array(z.string()),
  behavioural_observations: z.array(z.string()),
  recommended_loan_band: z.object({
    min_kobo: z.number(),
    max_kobo: z.number(),
  }),
  summary_for_worker: z.string(),
});

type AIAssessment = z.infer<typeof AIAssessmentSchema>;

// Module-level 1-hour in-memory cache
const cache = new Map<string, { data: AIAssessment; expiresAt: number }>();
const TTL_MS = 60 * 60 * 1000;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workerId = searchParams.get('worker_id');

    if (!workerId || !/^[0-9a-f-]{36}$/i.test(workerId)) {
      return Response.json(
        { success: false, error: 'worker_id query param is required and must be a UUID' },
        { status: 400 }
      );
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return Response.json(
        { success: false, error: 'AI assessment not configured' },
        { status: 503 }
      );
    }

    // Serve from cache if fresh
    const cached = cache.get(workerId);
    if (cached && Date.now() < cached.expiresAt) {
      console.log(`[AI-CREDIT] Cache hit for worker ${workerId}`);
      return Response.json({ success: true, assessment: cached.data, cached: true });
    }

    console.log(`[AI-CREDIT] Fetching assessment for worker ${workerId}`);

    // Load worker stats
    const { data: worker } = await supabase
      .from('workers')
      .select('trust_score, jobs_completed, total_earnings_kobo, trade, users!inner(name)')
      .eq('user_id', workerId)
      .maybeSingle();

    if (!worker) {
      return Response.json({ success: false, error: 'Worker not found' }, { status: 404 });
    }

    // Last 20 completed jobs with customer feedback
    const { data: recentJobs } = await supabase
      .from('jobs')
      .select('customer_rating, customer_comment, amount_kobo, created_at')
      .eq('worker_id', workerId)
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(20);

    // Disputed job count
    const { count: disputeCount } = await supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('worker_id', workerId)
      .eq('status', 'disputed');

    const workerName = (worker as { users?: { name?: string } }).users?.name ?? 'Unknown';

    const comments = (recentJobs ?? [])
      .filter((j) => j.customer_comment)
      .map((j) => `  • "${j.customer_comment}" (${j.customer_rating}/5)`);

    const prompt = `Assess the creditworthiness of the following skilled tradesperson for an equipment loan.

Worker: ${workerName}
Trade: ${worker.trade}
Completed jobs: ${worker.jobs_completed}
Total earnings: ${formatNaira(worker.total_earnings_kobo)}
Trust score: ${worker.trust_score}/5
Disputed jobs: ${disputeCount ?? 0}

Recent customer feedback (most recent first):
${comments.length > 0 ? comments.join('\n') : '  No written comments yet.'}

Based on this data, submit a structured credit assessment.`;

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const start = Date.now();
    const msg = await anthropic.messages.create({
      model: 'claude-opus-4-7',
      max_tokens: 1024,
      system:
        'You are a credit analyst for a Nigerian microfinance platform serving informal skilled tradespeople. Assess fairly, concisely, and with cultural awareness. Keep arrays to 2-3 items max. The summary_for_worker should be warm, plain-language, and address the worker directly as "you".',
      tools: [
        {
          name: 'submit_assessment',
          description: 'Submit the structured behavioural credit assessment',
          input_schema: {
            type: 'object' as const,
            properties: {
              verdict: {
                type: 'string',
                enum: ['excellent', 'good', 'fair', 'poor'],
                description: 'Overall credit assessment verdict',
              },
              strengths: {
                type: 'array',
                items: { type: 'string' },
                description: '2-3 key strengths observed in the work history',
              },
              risks: {
                type: 'array',
                items: { type: 'string' },
                description: '0-2 risk factors to flag (empty array if none)',
              },
              behavioural_observations: {
                type: 'array',
                items: { type: 'string' },
                description: '2-3 observations about customer relationship patterns',
              },
              recommended_loan_band: {
                type: 'object',
                properties: {
                  min_kobo: { type: 'number', description: 'Minimum recommended loan in kobo' },
                  max_kobo: { type: 'number', description: 'Maximum recommended loan in kobo' },
                },
                required: ['min_kobo', 'max_kobo'],
              },
              summary_for_worker: {
                type: 'string',
                description:
                  '2-3 sentences in plain language for the worker to read. Address them as "you".',
              },
            },
            required: [
              'verdict',
              'strengths',
              'risks',
              'behavioural_observations',
              'recommended_loan_band',
              'summary_for_worker',
            ],
          },
        },
      ],
      tool_choice: { type: 'tool', name: 'submit_assessment' },
      messages: [{ role: 'user', content: prompt }],
    });

    console.log(`[AI-CREDIT] Claude responded in ${Date.now() - start}ms`);

    const toolBlock = msg.content.find((b) => b.type === 'tool_use');
    if (!toolBlock || toolBlock.type !== 'tool_use') {
      throw new Error('No tool_use block in Claude response');
    }

    const parsed = AIAssessmentSchema.safeParse(toolBlock.input);
    if (!parsed.success) {
      console.error('[AI-CREDIT] Zod validation failed:', parsed.error.issues);
      return Response.json(
        { success: false, error: 'AI response validation failed' },
        { status: 502 }
      );
    }

    cache.set(workerId, { data: parsed.data, expiresAt: Date.now() + TTL_MS });

    return Response.json({ success: true, assessment: parsed.data, cached: false });
  } catch (err) {
    console.error('[AI-CREDIT] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
