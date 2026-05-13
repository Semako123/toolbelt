import crypto from 'crypto';
import type { SquadWebhookPayload } from './types';

export function formatNaira(kobo: number): string {
  const naira = kobo / 100;
  return `₦${new Intl.NumberFormat('en-NG', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(naira)}`;
}

export function verifySquadWebhook(
  payload: SquadWebhookPayload,
  signature: string,
  secretKey: string
): boolean {
  const dataToHash = [
    payload.transaction_reference,
    payload.virtual_account_number,
    payload.currency,
    payload.principal_amount,
    payload.settled_amount,
    payload.customer_identifier,
  ].join('|');

  const generated = crypto
    .createHmac('sha512', secretKey)
    .update(dataToHash)
    .digest('hex');

  return generated === signature;
}

export function generateCustomerIdentifier(workerUuid: string): string {
  return `TOOLBELT_${workerUuid.slice(0, 8)}`;
}

export function generateTransferReference(jobId: string): string {
  const merchantId = process.env.SQUAD_MERCHANT_ID ?? 'TOOLBELT';
  return `${merchantId}_${jobId}_${Date.now()}`;
}

export function generatePaymentRef(jobId: string): string {
  return `TOOLBELT_PAY_${jobId}_${Date.now()}`;
}

// Returns the jobId UUID encoded in the ref, or null if the format doesn't match.
export function extractJobIdFromPaymentRef(ref: string): string | null {
  const match = ref.match(
    /^TOOLBELT_PAY_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_\d+$/i
  );
  return match ? match[1] : null;
}
