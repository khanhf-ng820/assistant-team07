-- CARENTA opaque Forwarding Aliases & transient Gmail verification state (issue #145).
--
-- Each Student Identity gets at most one active opaque Forwarding Alias
-- (never embedding auth.uid()). Regenerating revokes the previous alias
-- immediately and clears any transient Gmail forwarding verification state.
--
-- Client JWTs are read-only on this table; alias creation, regeneration,
-- webhook lookup, and transient verification state updates are performed by
-- the FastAPI backend using the service role.

create table public.forwarding_aliases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  alias_local_part text not null check (char_length(alias_local_part) >= 12),
  alias_email text not null unique check (alias_email = lower(alias_email)),
  is_active boolean not null default true,
  verification_code text,
  verification_link text,
  verification_received_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((is_active and revoked_at is null) or (not is_active and revoked_at is not null))
);

create unique index forwarding_aliases_one_active_per_owner
  on public.forwarding_aliases (owner_id)
  where is_active = true;

create index forwarding_aliases_active_email_idx
  on public.forwarding_aliases (alias_email)
  where is_active = true;

create trigger set_forwarding_aliases_updated_at
  before update on public.forwarding_aliases
  for each row execute function public.set_updated_at();

alter table public.forwarding_aliases enable row level security;
revoke all on public.forwarding_aliases from anon, authenticated;
grant select on public.forwarding_aliases to authenticated;

create policy "forwarding_aliases: owner can read" on public.forwarding_aliases
  for select to authenticated using (owner_id = (select auth.uid()));
