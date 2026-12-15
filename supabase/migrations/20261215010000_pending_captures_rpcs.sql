-- Atomic Pending Captures, Order Items, and review transition RPCs for service-role backend (#155).
--
-- 1. Expands public.transactions.source check constraint to allow 'email'.
-- 2. Adds pending_captures_claimed_tx_uidx to prevent concurrent ATTACH/CONFIRM claims
--    on the same transaction.
-- 3. Adds service_role-only SECURITY DEFINER RPCs for atomic ingest and review transitions
--    across public.pending_captures, public.order_items, public.inbound_email_events,
--    and public.transactions.

alter table public.transactions
  drop constraint if exists transactions_source_check,
  add constraint transactions_source_check
    check (source in ('manual', 'receipt', 'voice', 'email'));

create unique index if not exists pending_captures_claimed_tx_uidx
  on public.pending_captures (owner_id, confirmed_transaction_id)
  where confirmed_transaction_id is not null and status in ('confirmed', 'attached');

-- ---------------------------------------------------------------------------
-- Atomic Pending Capture + Order Items + Inbound Email Event creation
-- ---------------------------------------------------------------------------

create or replace function public.create_pending_capture_with_items(
  p_owner_id uuid,
  p_alias_email text,
  p_source text,
  p_platform text,
  p_external_order_id text,
  p_merchant text,
  p_order_date date,
  p_total_paid bigint,
  p_shipping_fee bigint,
  p_discount_total bigint,
  p_payment_method text,
  p_needs_review boolean,
  p_review_reason text,
  p_message_id text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_message_id text := nullif(trim(coalesce(p_message_id, '')), '');
  v_order_id text := nullif(upper(trim(coalesce(p_external_order_id, ''))), '');
  v_alias_email text := lower(trim(coalesce(p_alias_email, '')));
  v_existing_id uuid;
  v_capture public.pending_captures%rowtype;
  v_items_json jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text, 1));

  if v_message_id is not null then
    if exists (
      select 1
      from public.inbound_email_events
      where owner_id = p_owner_id
        and message_id = v_message_id
      limit 1
    ) then
      return jsonb_build_object(
        'outcome', 'deduplicated',
        'reason', 'duplicate_message_id',
        'existing_capture_id', null,
        'capture', null
      );
    end if;
  end if;

  if v_order_id is not null then
    select id
    into v_existing_id
    from public.pending_captures
    where owner_id = p_owner_id
      and platform = p_platform
      and external_order_id = v_order_id
    limit 1;

    if v_existing_id is not null then
      insert into public.inbound_email_events (
        owner_id,
        alias_email,
        message_id,
        external_order_id,
        status,
        reason
      )
      values (
        p_owner_id,
        v_alias_email,
        v_message_id,
        v_order_id,
        'deduplicated',
        'duplicate_external_order_id'
      )
      on conflict (owner_id, message_id) where owner_id is not null and message_id is not null
      do nothing;

      return jsonb_build_object(
        'outcome', 'deduplicated',
        'reason', 'duplicate_external_order_id',
        'existing_capture_id', v_existing_id,
        'capture', null
      );
    end if;
  end if;

  insert into public.pending_captures (
    owner_id,
    source,
    platform,
    external_order_id,
    merchant,
    order_date,
    total_paid,
    shipping_fee,
    discount_total,
    payment_method,
    needs_review,
    review_reason,
    status
  )
  values (
    p_owner_id,
    p_source,
    p_platform,
    v_order_id,
    p_merchant,
    p_order_date,
    p_total_paid,
    p_shipping_fee,
    p_discount_total,
    p_payment_method,
    p_needs_review,
    p_review_reason,
    'pending'
  )
  returning * into v_capture;

  insert into public.order_items (
    owner_id,
    pending_capture_id,
    name,
    quantity,
    unit_price,
    line_total,
    item_category
  )
  select
    p_owner_id,
    v_capture.id,
    item.name,
    item.quantity,
    item.unit_price,
    item.line_total,
    item.item_category
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as item(
    name text,
    quantity integer,
    unit_price bigint,
    line_total bigint,
    item_category text
  );

  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at, oi.id), '[]'::jsonb)
  into v_items_json
  from public.order_items oi
  where oi.pending_capture_id = v_capture.id
    and oi.owner_id = p_owner_id;

  insert into public.inbound_email_events (
    owner_id,
    alias_email,
    message_id,
    external_order_id,
    status,
    reason
  )
  values (
    p_owner_id,
    v_alias_email,
    v_message_id,
    v_order_id,
    'pending_capture_created',
    p_review_reason
  );

  return jsonb_build_object(
    'outcome', 'created',
    'reason', p_review_reason,
    'existing_capture_id', null,
    'capture', to_jsonb(v_capture) || jsonb_build_object('order_items', v_items_json)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic CONFIRM review transition
-- ---------------------------------------------------------------------------

create or replace function public.confirm_pending_capture(
  p_owner_id uuid,
  p_capture_id uuid,
  p_amount bigint,
  p_category text,
  p_occurred_on date,
  p_note text,
  p_item_categories jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_capture public.pending_captures%rowtype;
  v_tx public.transactions%rowtype;
  v_invalid_item_id text;
  v_items_json jsonb;
begin
  select *
  into v_capture
  from public.pending_captures
  where id = p_capture_id
    and owner_id = p_owner_id
  for update;

  if not found then
    raise exception 'PENDING_CAPTURE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_capture.status <> 'pending' then
    raise exception 'PENDING_CAPTURE_ALREADY_RESOLVED:%', v_capture.status using errcode = 'P0001';
  end if;

  select k
  into v_invalid_item_id
  from jsonb_object_keys(coalesce(p_item_categories, '{}'::jsonb)) as k
  where not exists (
    select 1
    from public.order_items oi
    where oi.pending_capture_id = p_capture_id
      and oi.owner_id = p_owner_id
      and oi.id::text = k
  )
  limit 1;

  if v_invalid_item_id is not null then
    raise exception 'INVALID_ORDER_ITEM_ID:%', v_invalid_item_id using errcode = 'P0001';
  end if;

  insert into public.transactions (
    owner_id,
    kind,
    amount_vnd,
    category,
    occurred_on,
    note,
    source,
    idempotency_key
  )
  values (
    p_owner_id,
    'expense',
    p_amount,
    p_category,
    p_occurred_on,
    p_note,
    'email',
    'pending-capture:' || p_capture_id::text
  )
  returning * into v_tx;

  update public.order_items oi
  set
    transaction_id = v_tx.id,
    item_category = coalesce(p_item_categories ->> oi.id::text, oi.item_category)
  where oi.pending_capture_id = p_capture_id
    and oi.owner_id = p_owner_id;

  update public.pending_captures
  set
    status = 'confirmed',
    confirmed_transaction_id = v_tx.id
  where id = p_capture_id
    and owner_id = p_owner_id
  returning * into v_capture;

  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at, oi.id), '[]'::jsonb)
  into v_items_json
  from public.order_items oi
  where oi.pending_capture_id = p_capture_id
    and oi.owner_id = p_owner_id;

  return jsonb_build_object(
    'pending_capture', to_jsonb(v_capture) || jsonb_build_object('order_items', v_items_json),
    'transaction', to_jsonb(v_tx)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic ATTACH review transition
-- ---------------------------------------------------------------------------

create or replace function public.attach_pending_capture(
  p_owner_id uuid,
  p_capture_id uuid,
  p_target_transaction_id uuid,
  p_item_categories jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_capture public.pending_captures%rowtype;
  v_tx public.transactions%rowtype;
  v_invalid_item_id text;
  v_items_json jsonb;
begin
  select *
  into v_capture
  from public.pending_captures
  where id = p_capture_id
    and owner_id = p_owner_id
  for update;

  if not found then
    raise exception 'PENDING_CAPTURE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_capture.status <> 'pending' then
    raise exception 'PENDING_CAPTURE_ALREADY_RESOLVED:%', v_capture.status using errcode = 'P0001';
  end if;

  select k
  into v_invalid_item_id
  from jsonb_object_keys(coalesce(p_item_categories, '{}'::jsonb)) as k
  where not exists (
    select 1
    from public.order_items oi
    where oi.pending_capture_id = p_capture_id
      and oi.owner_id = p_owner_id
      and oi.id::text = k
  )
  limit 1;

  if v_invalid_item_id is not null then
    raise exception 'INVALID_ORDER_ITEM_ID:%', v_invalid_item_id using errcode = 'P0001';
  end if;

  select *
  into v_tx
  from public.transactions
  where id = p_target_transaction_id
    and owner_id = p_owner_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'TARGET_TRANSACTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_tx.kind <> 'expense' then
    raise exception 'INVALID_TARGET_TRANSACTION' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.pending_captures
    where owner_id = p_owner_id
      and confirmed_transaction_id = p_target_transaction_id
      and status in ('confirmed', 'attached')
  ) then
    raise exception 'TARGET_TRANSACTION_ALREADY_CLAIMED' using errcode = 'P0001';
  end if;

  if v_tx.amount_vnd <> v_capture.total_paid
    or abs(v_tx.occurred_on - v_capture.order_date) > 1 then
    raise exception 'TARGET_TRANSACTION_MISMATCH' using errcode = 'P0001';
  end if;

  update public.order_items oi
  set
    transaction_id = v_tx.id,
    item_category = coalesce(p_item_categories ->> oi.id::text, oi.item_category)
  where oi.pending_capture_id = p_capture_id
    and oi.owner_id = p_owner_id;

  update public.pending_captures
  set
    status = 'attached',
    confirmed_transaction_id = v_tx.id
  where id = p_capture_id
    and owner_id = p_owner_id
  returning * into v_capture;

  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at, oi.id), '[]'::jsonb)
  into v_items_json
  from public.order_items oi
  where oi.pending_capture_id = p_capture_id
    and oi.owner_id = p_owner_id;

  return jsonb_build_object(
    'pending_capture', to_jsonb(v_capture) || jsonb_build_object('order_items', v_items_json),
    'transaction', to_jsonb(v_tx)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic IGNORE review transition
-- ---------------------------------------------------------------------------

create or replace function public.ignore_pending_capture(
  p_owner_id uuid,
  p_capture_id uuid,
  p_item_categories jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_capture public.pending_captures%rowtype;
  v_invalid_item_id text;
  v_items_json jsonb;
begin
  select *
  into v_capture
  from public.pending_captures
  where id = p_capture_id
    and owner_id = p_owner_id
  for update;

  if not found then
    raise exception 'PENDING_CAPTURE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_capture.status <> 'pending' then
    raise exception 'PENDING_CAPTURE_ALREADY_RESOLVED:%', v_capture.status using errcode = 'P0001';
  end if;

  select k
  into v_invalid_item_id
  from jsonb_object_keys(coalesce(p_item_categories, '{}'::jsonb)) as k
  where not exists (
    select 1
    from public.order_items oi
    where oi.pending_capture_id = p_capture_id
      and oi.owner_id = p_owner_id
      and oi.id::text = k
  )
  limit 1;

  if v_invalid_item_id is not null then
    raise exception 'INVALID_ORDER_ITEM_ID:%', v_invalid_item_id using errcode = 'P0001';
  end if;

  update public.pending_captures
  set status = 'ignored'
  where id = p_capture_id
    and owner_id = p_owner_id
  returning * into v_capture;

  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at, oi.id), '[]'::jsonb)
  into v_items_json
  from public.order_items oi
  where oi.pending_capture_id = p_capture_id
    and oi.owner_id = p_owner_id;

  return jsonb_build_object(
    'pending_capture', to_jsonb(v_capture) || jsonb_build_object('order_items', v_items_json),
    'transaction', null
  );
end;
$$;

revoke all on function public.create_pending_capture_with_items(uuid, text, text, text, text, text, date, bigint, bigint, bigint, text, boolean, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_pending_capture_with_items(uuid, text, text, text, text, text, date, bigint, bigint, bigint, text, boolean, text, text, jsonb) to service_role;

revoke all on function public.confirm_pending_capture(uuid, uuid, bigint, text, date, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_pending_capture(uuid, uuid, bigint, text, date, text, jsonb) to service_role;

revoke all on function public.attach_pending_capture(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.attach_pending_capture(uuid, uuid, uuid, jsonb) to service_role;

revoke all on function public.ignore_pending_capture(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ignore_pending_capture(uuid, uuid, jsonb) to service_role;
