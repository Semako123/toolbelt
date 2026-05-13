import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { formatNaira } from '@/lib/utils';

const CreateJobSchema = z.object({
  worker_id: z.string().uuid(),
  description: z.string().min(5).max(500),
  address: z.string().optional(),
  amount_kobo: z.number().int().min(1000), // minimum ₦10
  customer_phone: z.string().regex(/^0[789][01]\d{8}$/, 'Invalid Nigerian phone number'),
  customer_name: z.string().min(2).max(100),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = CreateJobSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { worker_id, description, address, amount_kobo, customer_phone, customer_name } =
      parsed.data;

    // Verify worker exists and has a virtual account
    const { data: worker } = await supabase
      .from('workers')
      .select('squad_virtual_account_number, user_id')
      .eq('user_id', worker_id)
      .maybeSingle();

    if (!worker || !worker.squad_virtual_account_number) {
      return Response.json(
        { success: false, error: 'Worker not found or does not have a virtual account set up' },
        { status: 400 }
      );
    }

    // Fetch worker's name
    const { data: workerUser } = await supabase
      .from('users')
      .select('name')
      .eq('id', worker_id)
      .single();

    // Upsert customer by phone
    const { data: customer, error: customerError } = await supabase
      .from('users')
      .upsert(
        { phone: customer_phone, name: customer_name, role: 'customer' },
        { onConflict: 'phone', ignoreDuplicates: false }
      )
      .select('id')
      .single();

    if (customerError || !customer) {
      console.error('[jobs/create] Customer upsert failed:', customerError);
      return Response.json({ success: false, error: 'Failed to create customer' }, { status: 500 });
    }

    // Create job
    const { data: job, error: jobError } = await supabase
      .from('jobs')
      .insert({
        customer_id: customer.id,
        worker_id,
        description,
        address: address ?? null,
        amount_kobo,
        status: 'pending_payment',
      })
      .select('id')
      .single();

    if (jobError || !job) {
      console.error('[jobs/create] Job insert failed:', jobError);
      return Response.json({ success: false, error: 'Failed to create job' }, { status: 500 });
    }

    return Response.json(
      {
        success: true,
        job_id: job.id,
        customer_id: customer.id,
        worker_virtual_account_number: worker.squad_virtual_account_number,
        worker_name: workerUser?.name ?? null,
        amount_kobo,
        amount_display: formatNaira(amount_kobo),
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[jobs/create] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
