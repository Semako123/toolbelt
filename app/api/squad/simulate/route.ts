import { z } from 'zod';
import { simulatePayment } from '@/lib/squad';

const SimulateSchema = z.object({
  virtual_account_number: z.string().min(1),
  amount: z.number().positive(), // naira
});

export async function POST(req: Request) {
  if (process.env.NODE_ENV === 'production' && process.env.DEMO_MODE !== 'true') {
    return Response.json(
      { success: false, error: 'Simulation not available in production' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = SimulateSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const squadRes = await simulatePayment({
      virtual_account_number: parsed.data.virtual_account_number,
      amount: String(parsed.data.amount),
    });

    return Response.json({
      success: true,
      message: 'Payment simulated. Webhook will fire shortly.',
      squad_response: squadRes,
    });
  } catch (err) {
    console.error('[squad/simulate] Error:', err);
    return Response.json(
      { success: false, error: 'Simulation failed', details: String(err) },
      { status: 502 }
    );
  }
}
