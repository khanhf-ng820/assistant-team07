-- CARENTA inbound email audit/dedup, Pending Captures, and Order Items (issue #147).
--
-- Security & Privacy Invariants (ADR-0005):
-- 1. Raw email HTML/text bodies are NEVER persisted in any table.
-- 2. inbound_email_events records only metadata/status for audit & message_id dedup.
-- 3. pending_captures are unconfirmed proposals that never alter transactions,
--    cash balances, or Safe-to-Spend until explicitly confirmed or attached.
-- 4. order_items use a closed 7-key taxonomy and composite FKs to prevent
--    cross-owner attachment.

create table public.inbound_email_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles (id) on delete cascade,
  alias_email text,
  message_id text,
  external_order_id text,
  status text not null check (
    status in ('pending_capture_created', 'deduplicated', 'verification_stored', 'ignored')
  ),
  reason text,
  received_at timestamptz not null default now()
);

create unique index inbound_email_events_owner_message_uidx
  on public.inbound_email_events (owner_id, message_id)
  where owner_id is not null and message_id is not null;

alter table public.inbound_email_events enable row level security;
revoke all on public.inbound_email_events from anon, authenticated;

create table public.pending_captures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  source text not null default 'shopee_email' check (source in ('shopee_email', 'sample_test')),
  platform text not null default 'shopee_vn',
  external_order_id text,
  merchant text not null default 'Shopee',
  order_date date not null,
  total_paid bigint not null check (total_paid > 0),
  shipping_fee bigint not null default 0 check (shipping_fee >= 0),
  discount_total bigint not null default 0 check (discount_total >= 0),
  payment_method text not null default 'unknown' check (
    payment_method in ('shopeepay', 'cod', 'card', 'bank_transfer', 'spaylater', 'unknown')
  ),
  needs_review boolean not null default false,
  review_reason text,
  status text not null default 'pending' check (
    status in ('pending', 'confirmed', 'attached', 'ignored')
  ),
  confirmed_transaction_id uuid references public.transactions (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pending_captures_id_owner_key unique (id, owner_id)
);

create unique index pending_captures_owner_platform_order_uidx
  on public.pending_captures (owner_id, platform, external_order_id)
  where external_order_id is not null;

create index pending_captures_owner_status_idx
  on public.pending_captures (owner_id, status, created_at desc);

create trigger set_pending_captures_updated_at
  before update on public.pending_captures
  for each row execute function public.set_updated_at();

alter table public.pending_captures enable row level security;
revoke all on public.pending_captures from anon, authenticated;
grant select on public.pending_captures to authenticated;

create policy "pending_captures: owner can read" on public.pending_captures
  for select to authenticated using (owner_id = (select auth.uid()));

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  pending_capture_id uuid not null,
  transaction_id uuid,
  name text not null check (char_length(trim(name)) > 0),
  quantity integer not null default 1 check (quantity > 0),
  unit_price bigint not null check (unit_price >= 0),
  line_total bigint not null check (line_total >= 0),
  item_category text not null check (
    item_category in (
      'study',
      'snacks_drinks',
      'fashion',
      'tech_accessories',
      'personal_care',
      'dorm_living',
      'other'
    )
  ),
  created_at timestamptz not null default now(),
  constraint order_items_pending_capture_fk
    foreign key (pending_capture_id, owner_id)
    references public.pending_captures (id, owner_id)
    on delete cascade,
  constraint order_items_transaction_fk
    foreign key (transaction_id, owner_id)
    references public.transactions (id, owner_id)
    on delete set null
);

create index order_items_pending_capture_idx
  on public.order_items (pending_capture_id);

alter table public.order_items enable row level security;
revoke all on public.order_items from anon, authenticated;
grant select on public.order_items to authenticated;

create policy "order_items: owner can read" on public.order_items
  for select to authenticated using (owner_id = (select auth.uid()));
