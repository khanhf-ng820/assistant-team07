"""Static checks on the #155 pending_captures_rpcs migration (no live Postgres in CI yet)."""

from __future__ import annotations

import re
from pathlib import Path

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "supabase"
    / "migrations"
    / "20261215010000_pending_captures_rpcs.sql"
)


def _load_sql() -> str:
    raw = MIGRATION_PATH.read_text(encoding="utf-8")
    return re.sub(r"--[^\n]*", "", raw).lower()


def test_transactions_source_allows_email_and_claimed_tx_index_exists():
    sql = _load_sql()
    assert "alter table public.transactions" in sql
    assert "transactions_source_check" in sql
    assert "check (source in ('manual', 'receipt', 'voice', 'email'))" in sql
    assert "create unique index if not exists pending_captures_claimed_tx_uidx" in sql
    assert "on public.pending_captures (owner_id, confirmed_transaction_id)" in sql
    assert "where confirmed_transaction_id is not null and status in ('confirmed', 'attached')" in sql


def test_create_pending_capture_rpc_is_atomic_and_security_definer():
    sql = _load_sql()
    assert "create or replace function public.create_pending_capture_with_items(" in sql
    fn = sql[sql.index("create or replace function public.create_pending_capture_with_items") :]
    fn = fn[: fn.index("$$;")]
    assert "security definer" in fn
    assert "set search_path = public, pg_temp" in fn
    assert "pg_advisory_xact_lock" in fn
    assert "from public.inbound_email_events" in fn
    assert "from public.pending_captures" in fn
    assert "insert into public.pending_captures" in fn
    assert "insert into public.order_items" in fn
    assert "insert into public.inbound_email_events" in fn


def test_review_rpcs_are_security_definer_and_lock_rows():
    sql = _load_sql()
    for fn_name in (
        "confirm_pending_capture",
        "attach_pending_capture",
        "ignore_pending_capture",
    ):
        marker = f"create or replace function public.{fn_name}("
        assert marker in sql
        fn = sql[sql.index(marker) :]
        fn = fn[: fn.index("$$;")]
        assert "security definer" in fn
        assert "set search_path = public, pg_temp" in fn
        assert "for update" in fn
        assert "pending_capture_not_found" in fn
        assert "pending_capture_already_resolved" in fn
        assert "invalid_order_item_id" in fn

    confirm_fn = sql[sql.index("create or replace function public.confirm_pending_capture") :]
    confirm_fn = confirm_fn[: confirm_fn.index("$$;")]
    assert "insert into public.transactions" in confirm_fn
    assert "'email'" in confirm_fn
    assert "'pending-capture:'" in confirm_fn
    assert "update public.order_items" in confirm_fn
    assert "update public.pending_captures" in confirm_fn

    attach_fn = sql[sql.index("create or replace function public.attach_pending_capture") :]
    attach_fn = attach_fn[: attach_fn.index("$$;")]
    assert "target_transaction_not_found" in attach_fn
    assert "invalid_target_transaction" in attach_fn
    assert "target_transaction_already_claimed" in attach_fn
    assert "target_transaction_mismatch" in attach_fn
    assert "deleted_at is null" in attach_fn
    assert "update public.order_items" in attach_fn
    assert "update public.pending_captures" in attach_fn


def test_all_pending_capture_rpcs_restricted_to_service_role():
    sql = _load_sql()
    for signature in (
        "public.create_pending_capture_with_items(uuid, text, text, text, text, text, date, bigint, bigint, bigint, text, boolean, text, text, jsonb)",
        "public.confirm_pending_capture(uuid, uuid, bigint, text, date, text, jsonb)",
        "public.attach_pending_capture(uuid, uuid, uuid, jsonb)",
        "public.ignore_pending_capture(uuid, uuid, jsonb)",
    ):
        assert f"revoke all on function {signature} from public, anon, authenticated;" in sql
        assert f"grant execute on function {signature} to service_role;" in sql
