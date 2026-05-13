-- Toolbelt schema — paste into Supabase SQL Editor (Project → SQL Editor → New query)

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  name text not null,
  role text not null check (role in ('worker', 'customer', 'both')),
  tier integer not null default 0 check (tier between 0 and 3),
  bvn text,
  dob date,
  gender text,
  address text,
  created_at timestamptz default now()
);

create table if not exists workers (
  user_id uuid primary key references users(id),
  trade text not null,
  squad_customer_identifier text unique not null,
  squad_virtual_account_number text unique,
  trust_score numeric(3,2) default 0,
  jobs_completed integer default 0,
  total_earnings_kobo bigint default 0,
  wallet_balance_kobo bigint default 0,
  payout_bank_code text,
  payout_account_number text,
  payout_account_name text,
  payout_verified_at timestamptz,
  ai_trust_multiplier numeric(4,3) not null default 1.0,
  created_at timestamptz default now()
);

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references users(id) not null,
  worker_id uuid references users(id) not null,
  description text not null,
  address text,
  amount_kobo bigint not null,
  status text not null default 'pending_payment' check (status in (
    'pending_payment', 'escrow_held', 'in_progress',
    'awaiting_confirmation', 'completed', 'disputed', 'cancelled'
  )),
  customer_rating integer check (customer_rating between 1 and 5),
  customer_comment text,
  created_at timestamptz default now(),
  paid_at timestamptz,
  completed_at timestamptz
);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references jobs(id),
  worker_id uuid references users(id) not null,
  squad_transaction_reference text unique not null,
  squad_virtual_account_number text not null,
  type text not null check (type in ('payment_in', 'escrow_release', 'payout', 'subcontract_split')),
  principal_amount_kobo bigint not null,
  settled_amount_kobo bigint not null,
  fee_kobo bigint not null default 0,
  sender_name text,
  raw_webhook_payload jsonb,
  created_at timestamptz default now()
);

create table if not exists subcontracts (
  job_id uuid primary key references jobs(id),
  primary_worker_id uuid references users(id) not null,
  secondary_worker_id uuid references users(id) not null,
  primary_split_percent integer not null check (primary_split_percent between 1 and 99),
  created_at timestamptz default now()
);

-- Migration: add AI trust multiplier (run this if adding to an existing database)
-- alter table workers add column if not exists ai_trust_multiplier numeric(4,3) not null default 1.0;

-- Indexes for common query patterns
create index if not exists idx_workers_squad_va on workers (squad_virtual_account_number);
create index if not exists idx_workers_squad_ci on workers (squad_customer_identifier);
create index if not exists idx_jobs_worker_status on jobs (worker_id, status, amount_kobo);
create index if not exists idx_transactions_ref on transactions (squad_transaction_reference);
create index if not exists idx_jobs_customer on jobs (customer_id);
create index if not exists idx_jobs_worker on jobs (worker_id);
