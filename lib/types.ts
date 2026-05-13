// Database row types

export interface User {
  id: string;
  phone: string;
  name: string;
  role: 'worker' | 'customer' | 'both';
  tier: 0 | 1 | 2 | 3;
  bvn: string | null;
  dob: string | null;
  gender: string | null;
  address: string | null;
  created_at: string;
}

export interface Worker {
  user_id: string;
  trade: string;
  squad_customer_identifier: string;
  squad_virtual_account_number: string | null;
  trust_score: number;
  jobs_completed: number;
  total_earnings_kobo: number;
  wallet_balance_kobo: number;
  payout_bank_code: string | null;
  payout_account_number: string | null;
  payout_account_name: string | null;
  payout_verified_at: string | null;
  ai_trust_multiplier: number;
  created_at: string;
}

export interface Job {
  id: string;
  customer_id: string;
  worker_id: string;
  description: string;
  address: string | null;
  amount_kobo: number;
  status:
    | 'pending_payment'
    | 'escrow_held'
    | 'in_progress'
    | 'awaiting_confirmation'
    | 'completed'
    | 'disputed'
    | 'cancelled';
  customer_rating: number | null;
  customer_comment: string | null;
  created_at: string;
  paid_at: string | null;
  completed_at: string | null;
}

export interface Transaction {
  id: string;
  job_id: string | null;
  worker_id: string;
  squad_transaction_reference: string;
  squad_virtual_account_number: string;
  type: 'payment_in' | 'escrow_release' | 'payout' | 'subcontract_split';
  principal_amount_kobo: number;
  settled_amount_kobo: number;
  fee_kobo: number;
  sender_name: string | null;
  raw_webhook_payload: Record<string, unknown> | null;
  created_at: string;
}

export interface Subcontract {
  job_id: string;
  primary_worker_id: string;
  secondary_worker_id: string;
  primary_split_percent: number;
  created_at: string;
}

// Join types for common queries

export interface WorkerWithUser extends Worker {
  users: User;
}

// Squad API types

export interface SquadWebhookPayload {
  transaction_reference: string;
  virtual_account_number: string;
  principal_amount: string;
  settled_amount: string;
  fee_charged: string;
  transaction_date: string;
  customer_identifier: string;
  transaction_indicator: string;
  remarks: string;
  currency: string;
  channel: string;
  sender_name: string;
  version: string;
}

export interface SquadVirtualAccountResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    virtual_account_number: string;
    customer_identifier: string;
    beneficiary_account: string;
    first_name: string;
    last_name: string;
    bank: string;
    [key: string]: unknown;
  };
}

export interface SquadAccountLookupResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    account_name: string;
    account_number: string;
  };
}

export interface SquadTransferResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    nip_transaction_reference?: string;
    transaction_reference: string;
    amount?: string;
    status?: string;
    [key: string]: unknown;
  };
}

export interface SquadMerchantBalanceResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    balance: number;
    [key: string]: unknown;
  };
}

export interface SquadSimulatePaymentResponse {
  status: number;
  success: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export interface SquadInitiateTransactionResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    checkout_url: string;
    transaction_ref: string;
    [key: string]: unknown;
  };
}

export interface SquadVerifyTransactionResponse {
  status: number;
  success: boolean;
  message: string;
  data: {
    transaction_status: string; // 'success' | 'pending' | 'failed'
    transaction_ref: string;
    amount: number;             // in kobo
    email: string;
    [key: string]: unknown;
  };
}

export interface SquadChargeSuccessfulWebhook {
  Event: 'charge_successful';
  TransactionRef: string;
  Body: {
    amount: number;           // in kobo
    transaction_ref: string;
    transaction_status: string;
    email: string;
    currency: string;
    [key: string]: unknown;
  };
}
