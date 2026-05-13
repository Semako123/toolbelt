import type {
  SquadVirtualAccountResponse,
  SquadAccountLookupResponse,
  SquadTransferResponse,
  SquadMerchantBalanceResponse,
  SquadSimulatePaymentResponse,
  SquadInitiateTransactionResponse,
  SquadVerifyTransactionResponse,
} from './types';

const BASE_URL = process.env.SQUAD_BASE_URL ?? 'https://sandbox-api-d.squadco.com';
const API_KEY = process.env.SQUAD_API_KEY ?? '';
const BENEFICIARY_ACCOUNT = process.env.SQUAD_BENEFICIARY_ACCOUNT ?? '';

async function squadFetch<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json();
  console.log(`[SQUAD] ${method} ${path} → ${res.status}`);

  if (!res.ok) {
    throw new Error(
      `[SQUAD] ${method} ${path} failed (${res.status}): ${JSON.stringify(data)}`
    );
  }

  return data as T;
}

export interface CreateVirtualAccountParams {
  customer_identifier: string;
  first_name: string;
  last_name: string;
  mobile_num: string;
  email: string;
  bvn: string;
  dob: string; // MM/DD/YYYY
  address: string;
  gender: '1' | '2';
}

/**
 * Creates a Squad virtual bank account for a worker.
 * Endpoint: POST /virtual-account
 *
 * The returned virtual_account_number is stored in workers.squad_virtual_account_number
 * and is the address customers pay into. Must be called once per worker — Squad will
 * reject duplicate customer_identifiers.
 *
 * Failure modes: BVN mismatch (Squad validates against their portal), duplicate
 * customer_identifier, Squad 5xx. In sandbox, arbitrary BVNs can fail — the signup
 * route handles this by retrying with a deterministic test BVN in non-production.
 *
 * @example
 * const result = await createVirtualAccount({
 *   customer_identifier: 'TOOLBELT_abc12345',
 *   first_name: 'Tunde', last_name: 'Adebayo',
 *   mobile_num: '08012345678', email: 'tunde@toolbelt.ng',
 *   bvn: '22312345678', dob: '07/19/1990',
 *   address: '22 Herbert Macaulay Way, Yaba', gender: '1',
 * });
 * const vaNumber = result.data?.virtual_account_number;
 */
export async function createVirtualAccount(
  params: CreateVirtualAccountParams
): Promise<SquadVirtualAccountResponse> {
  try {
    return await squadFetch<SquadVirtualAccountResponse>('POST', '/virtual-account', {
      ...params,
      beneficiary_account: BENEFICIARY_ACCOUNT,
    });
  } catch (err) {
    console.error('[SQUAD] createVirtualAccount failed:', err);
    throw err;
  }
}

/**
 * Triggers a fake inbound payment on a virtual account (sandbox only).
 * Endpoint: POST /virtual-account/simulate/payment
 *
 * This causes Squad to fire a webhook to our /api/webhooks/squad endpoint as if a
 * real bank transfer happened. Used exclusively for the demo "Simulate payment" button —
 * only shown when ?demo=1 is in the URL.
 *
 * @example
 * await simulatePayment({ virtual_account_number: '0123456789', amount: '8000' });
 */
export async function simulatePayment(params: {
  virtual_account_number: string;
  amount: string; // naira as string e.g. "100"
}): Promise<SquadSimulatePaymentResponse> {
  try {
    return await squadFetch<SquadSimulatePaymentResponse>(
      'POST',
      '/virtual-account/simulate/payment',
      params
    );
  } catch (err) {
    console.error('[SQUAD] simulatePayment failed:', err);
    throw err;
  }
}

/**
 * Verifies a bank account number before initiating a transfer.
 * Endpoint: POST /payout/account/lookup
 *
 * Squad mandates this before every fund transfer — skipping it will cause the transfer
 * to fail. Returns the account_name which is then passed to fundTransfer().
 *
 * Failure modes: invalid bank_code, account not found, merchant not yet eligible for
 * payouts in sandbox (Squad has a separate approval process for payout accounts).
 *
 * @example
 * const lookup = await lookupAccount({ bank_code: '058', account_number: '0123456789' });
 * if (lookup.success) console.log(lookup.data?.account_name);
 */
export async function lookupAccount(params: {
  bank_code: string;
  account_number: string;
}): Promise<SquadAccountLookupResponse> {
  try {
    return await squadFetch<SquadAccountLookupResponse>(
      'POST',
      '/payout/account/lookup',
      params
    );
  } catch (err) {
    console.error('[SQUAD] lookupAccount failed:', err);
    throw err;
  }
}

export interface FundTransferParams {
  remark: string;
  bank_code: string;
  currency_id: 'NGN';
  amount: string; // naira as string e.g. "8000"
  account_number: string;
  transaction_reference: string; // must start with SQUAD_MERCHANT_ID
  account_name: string;
}

/**
 * Transfers funds from our Squad merchant ledger to a worker's bank account.
 * Endpoint: POST /payout/transfer
 *
 * CRITICAL: transaction_reference must start with SQUAD_MERCHANT_ID (use
 * generateTransferReference() from lib/utils.ts). Never reuse a reference —
 * on error, call requeryTransfer() with the original ref rather than generating a new one.
 *
 * amount is in NAIRA as a string (e.g. "8000"), not kobo. Divide kobo by 100.
 *
 * A transfer is confirmed successful only when nip_transaction_reference is present
 * in the response. Absence means the transfer is ambiguous — requery before acting.
 *
 * @example
 * const ref = generateTransferReference(jobId);
 * const result = await fundTransfer({
 *   remark: 'Toolbelt payout', bank_code: '058', currency_id: 'NGN',
 *   amount: '8000', account_number: '0123456789',
 *   transaction_reference: ref, account_name: 'Tunde Adebayo',
 * });
 */
export async function fundTransfer(
  params: FundTransferParams
): Promise<SquadTransferResponse> {
  try {
    return await squadFetch<SquadTransferResponse>('POST', '/payout/transfer', params);
  } catch (err) {
    console.error('[SQUAD] fundTransfer failed:', err);
    throw err;
  }
}

/**
 * Re-checks the status of an ambiguous or failed transfer.
 * Endpoint: POST /payout/requery
 *
 * Use the SAME transaction_reference as the original fundTransfer() call — Squad uses it
 * to find the original transfer. Generating a new ref here will return "not found."
 * Called automatically by /api/jobs/[id]/confirm on 424 errors and when
 * nip_transaction_reference is absent from the transfer response.
 *
 * @example
 * const requery = await requeryTransfer({ transaction_reference: originalRef });
 */
export async function requeryTransfer(params: {
  transaction_reference: string;
}): Promise<SquadTransferResponse> {
  try {
    return await squadFetch<SquadTransferResponse>('POST', '/payout/requery', params);
  } catch (err) {
    console.error('[SQUAD] requeryTransfer failed:', err);
    throw err;
  }
}

/**
 * Returns our Squad merchant ledger balance in kobo.
 * Endpoint: GET /merchant/balance?currency_id=NGN
 *
 * @example
 * const { data } = await getMerchantBalance();
 * console.log(data?.balance); // kobo
 */
export async function getMerchantBalance(): Promise<SquadMerchantBalanceResponse> {
  try {
    return await squadFetch<SquadMerchantBalanceResponse>('GET', '/merchant/balance?currency_id=NGN');
  } catch (err) {
    console.error('[SQUAD] getMerchantBalance failed:', err);
    throw err;
  }
}

export interface InitiateTransactionParams {
  amount: number;           // kobo
  email: string;
  initiate_type: 'inline';
  transaction_ref: string;
  callback_url: string;
}

/**
 * Creates a Squad Payment Modal session for card/bank payments.
 * Endpoint: POST /transaction/initiate
 *
 * Used by /api/jobs/[id]/initiate-payment to generate a transaction_ref that the
 * Squad modal JS widget uses client-side. The transaction_ref is encoded with the
 * jobId (TOOLBELT_PAY_{jobId}_{timestamp}) so the charge_successful webhook can
 * resolve back to the job without a separate lookup table.
 *
 * amount is in KOBO (unlike fundTransfer which takes naira).
 *
 * @example
 * const result = await initiateTransaction({
 *   amount: 800000, email: 'kemi@example.com',
 *   initiate_type: 'inline', transaction_ref: 'TOOLBELT_PAY_<uuid>_<ts>',
 *   callback_url: 'https://app.toolbelt.ng/customer/pay/<jobId>',
 * });
 */
export async function initiateTransaction(
  params: InitiateTransactionParams
): Promise<SquadInitiateTransactionResponse> {
  try {
    return await squadFetch<SquadInitiateTransactionResponse>(
      'POST',
      '/transaction/initiate',
      params
    );
  } catch (err) {
    console.error('[SQUAD] initiateTransaction failed:', err);
    throw err;
  }
}

/**
 * Verifies that a Squad Payment Modal transaction was paid.
 * Endpoint: GET /transaction/verify/{transactionRef}
 *
 * Called by /api/jobs/[id]/verify-payment after the Squad modal fires its onSuccess
 * callback client-side. The client-side callback can be faked, so we verify server-side
 * before trusting the payment.
 *
 * @example
 * const result = await verifyTransaction('TOOLBELT_PAY_<uuid>_<ts>');
 * if (result.data?.transaction_status === 'Success') { ... }
 */
export async function verifyTransaction(
  transactionRef: string
): Promise<SquadVerifyTransactionResponse> {
  try {
    return await squadFetch<SquadVerifyTransactionResponse>(
      'GET',
      `/transaction/verify/${encodeURIComponent(transactionRef)}`
    );
  } catch (err) {
    console.error('[SQUAD] verifyTransaction failed:', err);
    throw err;
  }
}
