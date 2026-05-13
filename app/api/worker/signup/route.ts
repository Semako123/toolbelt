import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { createVirtualAccount } from '@/lib/squad';
import { generateCustomerIdentifier } from '@/lib/utils';

// In Squad sandbox, arbitrary BVNs are rejected. Derive a deterministic
// 11-digit numeric test BVN from a UUID so any input works in dev.
function sandboxTestBvn(userId: string): string {
  const hexSlice = userId.replace(/-/g, '').slice(0, 8);
  const numPart  = parseInt(hexSlice, 16) % 100_000_000;
  return '223' + String(numPart).padStart(8, '0');
}

function isBvnError(err: unknown): boolean {
  const s = String(err).toLowerCase();
  return s.includes('invalid bvn') || s.includes('validation failure');
}

const SignupSchema = z.object({
  phone: z.string().regex(/^0[789][01]\d{8}$/, 'Invalid Nigerian phone number'),
  firstName: z.string().min(1).max(50),
  lastName: z.string().min(1).max(50),
  trade: z.enum(['plumber', 'electrician', 'painter', 'ac_tech']),
  bvn: z.string().length(11).regex(/^\d+$/, 'BVN must be 11 digits'),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  gender: z.enum(['male', 'female']),
  address: z.string().min(5).max(200),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = SignupSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { success: false, error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { phone, firstName, lastName, trade, bvn, dob, gender, address } = parsed.data;
    const fullName = `${firstName} ${lastName}`;

    // Check duplicate phone
    const { data: existing } = await supabase
      .from('users')
      .select('id')
      .eq('phone', phone)
      .maybeSingle();

    if (existing) {
      // Check if this is an incomplete signup (Squad previously failed — no VA yet)
      const { data: existingWorker } = await supabase
        .from('workers')
        .select('user_id, squad_virtual_account_number, squad_customer_identifier')
        .eq('user_id', existing.id)
        .maybeSingle();

      if (existingWorker?.squad_virtual_account_number) {
        return Response.json(
          { success: false, error: 'An account already exists with this phone number' },
          { status: 409 }
        );
      }

      // Retry VA creation for incomplete signup
      if (existingWorker) {
        const [year, month, day] = dob.split('-');
        const squadDob = `${month}/${day}/${year}`;
        try {
          const retryRes = await createVirtualAccount({
            customer_identifier: existingWorker.squad_customer_identifier,
            first_name: firstName,
            last_name: lastName,
            mobile_num: phone,
            email: `${existingWorker.squad_customer_identifier.toLowerCase()}@toolbelt.ng`,
            bvn,
            dob: squadDob,
            address,
            gender: gender === 'male' ? '1' : '2',
          });
          const vaNumber = retryRes.data?.virtual_account_number ?? null;
          if (vaNumber) {
            await supabase
              .from('workers')
              .update({ squad_virtual_account_number: vaNumber })
              .eq('user_id', existing.id);
          }
          return Response.json(
            {
              
              
              success: true,
              user_id: existing.id,
              worker_id: existing.id,
              virtual_account_number: vaNumber,
              customer_identifier: existingWorker.squad_customer_identifier,
            },
            { status: 200 }
          );
        } catch (retryErr) {
          console.error('[SIGNUP] VA retry failed:', retryErr);
          if (process.env.NODE_ENV !== 'production' && isBvnError(retryErr)) {
            try {
              const testBvn = sandboxTestBvn(existing.id);
              console.log(`[SIGNUP] Sandbox BVN retry (existing user) with ${testBvn}`);
              const sandboxRes = await createVirtualAccount({
                customer_identifier: existingWorker.squad_customer_identifier,
                first_name: firstName,
                last_name: lastName,
                mobile_num: phone,
                email: `${existingWorker.squad_customer_identifier.toLowerCase()}@toolbelt.ng`,
                bvn: testBvn,
                dob: squadDob,
                address,
                gender: gender === 'male' ? '1' : '2',
              });
              const vaNumber = sandboxRes.data?.virtual_account_number ?? null;
              if (vaNumber) {
                await supabase.from('workers').update({ squad_virtual_account_number: vaNumber }).eq('user_id', existing.id);
              }
              return Response.json(
                { success: true, user_id: existing.id, worker_id: existing.id, virtual_account_number: vaNumber, customer_identifier: existingWorker.squad_customer_identifier },
                { status: 200 }
              );
            } catch (sandboxErr) {
              console.error('[SIGNUP] Sandbox BVN retry (existing user) failed:', sandboxErr);
            }
          }
          return Response.json(
            {
              success: true,
              user_id: existing.id,
              worker_id: existing.id,
              virtual_account_number: null,
              customer_identifier: existingWorker.squad_customer_identifier,
              va_pending: true,
            },
            { status: 200 }
          );
        }
      }

      return Response.json(
        { success: false, error: 'An account already exists with this phone number' },
        { status: 409 }
      );
    }

    // Insert user
    const { data: user, error: userError } = await supabase
      .from('users')
      .insert({ phone, name: fullName, role: 'worker', tier: 1, bvn, dob, gender, address })
      .select()
      .single();

    if (userError || !user) {
      console.error('[SIGNUP] Failed to insert user:', userError);
      return Response.json({ success: false, error: 'Failed to create account' }, { status: 500 });
    }

    const customerIdentifier = generateCustomerIdentifier(user.id);

    // Insert worker row
    const { error: workerError } = await supabase.from('workers').insert({
      user_id: user.id,
      trade,
      squad_customer_identifier: customerIdentifier,
    });

    if (workerError) {
      console.error('[SIGNUP] Failed to insert worker:', workerError);
      return Response.json({ success: false, error: 'Failed to create worker profile' }, { status: 500 });
    }

    // DOB: YYYY-MM-DD → MM/DD/YYYY for Squad
    const [year, month, day] = dob.split('-');
    const squadDob = `${month}/${day}/${year}`;

    // Call Squad
    try {
      const squadRes = await createVirtualAccount({
        customer_identifier: customerIdentifier,
        first_name: firstName,
        last_name: lastName,
        mobile_num: phone,
        email: `${customerIdentifier.toLowerCase()}@toolbelt.ng`,
        bvn,
        dob: squadDob,
        address,
        gender: gender === 'male' ? '1' : '2',
      });

      const virtualAccountNumber = squadRes.data?.virtual_account_number;

      if (virtualAccountNumber) {
        await supabase
          .from('workers')
          .update({ squad_virtual_account_number: virtualAccountNumber })
          .eq('user_id', user.id);
      }

      return Response.json(
        {
          success: true,
          user_id: user.id,
          worker_id: user.id,
          virtual_account_number: virtualAccountNumber ?? null,
          customer_identifier: customerIdentifier,
        },
        { status: 201 }
      );
    } catch (squadErr) {
      console.error('[SIGNUP] Squad VA creation failed:', squadErr);
      if (process.env.NODE_ENV !== 'production' && isBvnError(squadErr)) {
        try {
          const testBvn = sandboxTestBvn(user.id);
          console.log(`[SIGNUP] Sandbox BVN retry with ${testBvn}`);
          const sandboxRes = await createVirtualAccount({
            customer_identifier: customerIdentifier,
            first_name: firstName,
            last_name: lastName,
            mobile_num: phone,
            email: `${customerIdentifier.toLowerCase()}@toolbelt.ng`,
            bvn: testBvn,
            dob: squadDob,
            address,
            gender: gender === 'male' ? '1' : '2',
          });
          const virtualAccountNumber = sandboxRes.data?.virtual_account_number ?? null;
          if (virtualAccountNumber) {
            await supabase.from('workers').update({ squad_virtual_account_number: virtualAccountNumber }).eq('user_id', user.id);
          }
          return Response.json(
            { success: true, user_id: user.id, worker_id: user.id, virtual_account_number: virtualAccountNumber, customer_identifier: customerIdentifier },
            { status: 201 }
          );
        } catch (sandboxErr) {
          console.error('[SIGNUP] Sandbox BVN retry failed:', sandboxErr);
        }
      }
      // Squad failed — keep DB rows, worker can retry by re-submitting signup form
      return Response.json(
        {
          success: true,
          user_id: user.id,
          worker_id: user.id,
          virtual_account_number: null,
          customer_identifier: customerIdentifier,
          va_pending: true,
          ...(process.env.NODE_ENV !== 'production' && {
            squad_error: String(squadErr),
          }),
        },
        { status: 201 }
      );
    }
  } catch (err) {
    console.error('[SIGNUP] Unexpected error:', err);
    return Response.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
