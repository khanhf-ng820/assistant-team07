-- Shared receipt OCR limits and daily usage totals, visible only to the backend owner.
create table public.receipt_ocr_daily_usage (
  usage_date date not null,
  bucket text not null,
  attempts integer not null check (attempts between 1 and 100),
  primary key (usage_date, bucket)
);

alter table public.receipt_ocr_daily_usage enable row level security;
revoke all on public.receipt_ocr_daily_usage from public, anon, authenticated, service_role;

create or replace function public.reserve_receipt_ocr_attempt(p_owner_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := pg_catalog.timezone('Asia/Ho_Chi_Minh', pg_catalog.statement_timestamp())::date;
  v_global integer;
begin
  if p_owner_id is null then
    raise exception 'owner is required' using errcode = '22023';
  end if;

  -- Lock the global bucket before an account bucket across every worker.
  insert into public.receipt_ocr_daily_usage as usage (usage_date, bucket, attempts)
    values (v_today, 'all', 1)
    on conflict (usage_date, bucket) do update set attempts = usage.attempts + 1
    where usage.attempts < 100
    returning attempts into v_global;
  if not found then
    return 0;
  end if;

  insert into public.receipt_ocr_daily_usage as usage (usage_date, bucket, attempts)
    values (v_today, 'owner:' || pg_catalog.md5(p_owner_id::text), 1)
    on conflict (usage_date, bucket) do update set attempts = usage.attempts + 1
    where usage.attempts < 10;
  if not found then
    raise sqlstate 'P0429';
  end if;
  return v_global;
exception when sqlstate 'P0429' then
  -- The subtransaction rolls back the global increment when the account is full.
  return 0;
end;
$$;

revoke all on function public.reserve_receipt_ocr_attempt(uuid) from public, anon, authenticated;
grant execute on function public.reserve_receipt_ocr_attempt(uuid) to service_role;
