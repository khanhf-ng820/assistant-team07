"""Static checks on the #152 forwarding_alias_regenerate_rpc migration (no live Postgres in CI yet)."""

from __future__ import annotations

import re
from pathlib import Path

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "supabase"
    / "migrations"
    / "20261215000000_forwarding_alias_regenerate_rpc.sql"
)


def _load_sql() -> str:
    raw = MIGRATION_PATH.read_text(encoding="utf-8")
    return re.sub(r"--[^\n]*", "", raw).lower()


def test_regenerate_rpc_is_security_definer_with_pinned_search_path():
    sql = _load_sql()
    assert "create or replace function public.regenerate_forwarding_alias(" in sql
    assert "p_owner_id uuid" in sql
    assert "p_alias_local_part text" in sql
    assert "p_alias_email text" in sql
    assert "security definer" in sql
    assert "set search_path = public, pg_temp" in sql


def test_regenerate_rpc_locks_revokes_clears_and_inserts_atomically():
    sql = _load_sql()
    fn = sql[sql.index("create or replace function public.regenerate_forwarding_alias") :]
    assert "pg_advisory_xact_lock" in fn
    assert "update public.forwarding_aliases" in fn
    assert "is_active = false" in fn
    assert "revoked_at =" in fn
    assert "verification_code = null" in fn
    assert "verification_link = null" in fn
    assert "verification_received_at = null" in fn
    assert "insert into public.forwarding_aliases" in fn
    assert "returning *" in fn


def test_regenerate_rpc_execute_is_restricted_to_service_role():
    sql = _load_sql()
    assert (
        "revoke all on function public.regenerate_forwarding_alias(uuid, text, text) "
        "from public, anon, authenticated"
    ) in sql
    assert (
        "grant execute on function public.regenerate_forwarding_alias(uuid, text, text) "
        "to service_role"
    ) in sql
