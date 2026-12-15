-- Atomic Forwarding Alias regeneration RPC for service-role backend (#152).
--
-- Revokes any active Forwarding Alias for p_owner_id (clearing transient Gmail
-- verification state) and inserts the new active alias in a single transaction
-- serialized per owner via pg_advisory_xact_lock so the partial unique index
-- forwarding_aliases_one_active_per_owner is never violated or left empty.

create or replace function public.regenerate_forwarding_alias(
  p_owner_id uuid,
  p_alias_local_part text,
  p_alias_email text
)
returns setof public.forwarding_aliases
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text, 0));

  update public.forwarding_aliases
  set
    is_active = false,
    revoked_at = v_now,
    verification_code = null,
    verification_link = null,
    verification_received_at = null
  where owner_id = p_owner_id
    and is_active = true;

  return query
  insert into public.forwarding_aliases (
    owner_id,
    alias_local_part,
    alias_email,
    is_active
  )
  values (
    p_owner_id,
    p_alias_local_part,
    lower(trim(p_alias_email)),
    true
  )
  returning *;
end;
$$;

revoke all on function public.regenerate_forwarding_alias(uuid, text, text) from public, anon, authenticated;
grant execute on function public.regenerate_forwarding_alias(uuid, text, text) to service_role;
