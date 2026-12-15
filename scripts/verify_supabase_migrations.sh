#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATABASE_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/postgres}"

echo "==> Bootstrapping minimal Supabase auth/storage/role stubs"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

grant usage on schema public to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text
);

alter table storage.objects enable row level security;

create or replace function storage.foldername(name text)
returns text[]
language sql
immutable
as $$
  select string_to_array(name, '/');
$$;
SQL

echo "==> Applying supabase/migrations/*.sql in lexical order"
while IFS= read -r migration_file; do
  echo "  -> $(basename "$migration_file")"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration_file"
done < <(LC_ALL=C ls -1 "$ROOT_DIR"/supabase/migrations/*.sql)

echo "==> Verifying RLS and service_role-only SECURITY DEFINER RPC grants"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare
  v_table text;
  v_rls boolean;
  v_fn record;
begin
  foreach v_table in array array[
    'profiles',
    'transactions',
    'commitments',
    'goals',
    'goal_allocations',
    'capture_media',
    'receipt_ocr_daily_usage',
    'forwarding_aliases',
    'inbound_email_events',
    'pending_captures',
    'order_items'
  ] loop
    select c.relrowsecurity
    into v_rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = v_table
      and c.relkind = 'r';

    if v_rls is null then
      raise exception 'Expected table public.% does not exist', v_table;
    end if;
    if not v_rls then
      raise exception 'RLS is not enabled on public.%', v_table;
    end if;
  end loop;

  for v_fn in
    select
      p.oid,
      p.proname,
      p.prosecdef,
      p.proconfig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef = true
      and has_function_privilege('service_role', p.oid, 'EXECUTE')
  loop
    if has_function_privilege('anon', v_fn.oid, 'EXECUTE') then
      raise exception 'SECURITY DEFINER function public.% must not grant EXECUTE to anon', v_fn.proname;
    end if;
    if has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') then
      raise exception 'SECURITY DEFINER function public.% must not grant EXECUTE to authenticated', v_fn.proname;
    end if;
    if v_fn.proconfig is null
      or not exists (
        select 1
        from unnest(v_fn.proconfig) as cfg
        where cfg like 'search_path=%'
      )
    then
      raise exception 'SECURITY DEFINER function public.% must pin search_path', v_fn.proname;
    end if;
  end loop;
end
$$;
SQL

echo "==> All Supabase migrations and security checks passed."
