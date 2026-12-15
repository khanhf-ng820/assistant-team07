"""Forwarding Alias store protocol and Supabase PostgREST implementation (#152)."""

from __future__ import annotations

import datetime as dt
import secrets
from collections.abc import Callable
from typing import Any, Protocol

import httpx
from pydantic import BaseModel

from app.errors import ApiHttpError
from app.settings import DEFAULT_FORWARDING_DOMAIN, SupabaseSettings
from app.shopee_parser import normalize_email_address

_MAX_INSERT_ATTEMPTS = 5
_DEFAULT_TIMEOUT_SECONDS = 10.0


class GmailVerificationState(BaseModel):
    code: str | None = None
    link: str | None = None
    received_at: str | None = None


class ForwardingAliasResponse(BaseModel):
    alias_email: str
    created_at: str
    verification: GmailVerificationState | None = None


class ClearVerificationResponse(BaseModel):
    cleared: bool
    alias_email: str


class ForwardingAliasStore(Protocol):
    """Persistence boundary for opaque Forwarding Aliases and transient Gmail verification state."""

    def get_or_create_alias(self, owner_id: str) -> ForwardingAliasResponse: ...

    def regenerate_alias(self, owner_id: str) -> ForwardingAliasResponse: ...

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse: ...

    def resolve_active_owner(self, recipient_email: str) -> str | None: ...

    def store_verification(
        self,
        recipient_email: str,
        *,
        code: str | None,
        link: str | None,
    ) -> bool: ...


def build_forwarding_alias_candidate(
    domain: str,
    token_fn: Callable[[], str] | None = None,
) -> tuple[str, str]:
    """Generate an opaque `(alias_local_part, alias_email)` pair for Forwarding Alias creation."""
    token = token_fn() if token_fn is not None else secrets.token_hex(8)
    local_part = f"carenta-{token}"
    normalized_domain = domain.strip().lower() or DEFAULT_FORWARDING_DOMAIN
    return local_part, f"{local_part}@{normalized_domain}".lower()


def _unavailable_error() -> ApiHttpError:
    return ApiHttpError(
        503,
        "FORWARDING_ALIAS_STORE_UNAVAILABLE",
        "Forwarding Alias store is temporarily unavailable.",
    )


def _extract_pg_code(response: httpx.Response) -> str | None:
    try:
        payload = response.json()
    except ValueError:
        return None
    if isinstance(payload, dict):
        code = payload.get("code")
        return str(code) if code is not None else None
    return None


def _raise_for_postgrest_error(response: httpx.Response) -> None:
    pg_code = _extract_pg_code(response)
    if pg_code == "22P02":
        raise ApiHttpError(
            400,
            "INVALID_OWNER_ID",
            "Invalid Student Identity identifier for Forwarding Alias.",
        )
    if pg_code == "23503":
        raise ApiHttpError(
            409,
            "STUDENT_PROFILE_NOT_FOUND",
            "Student Identity profile does not exist.",
        )
    raise _unavailable_error()


def _row_to_response(row: dict[str, Any]) -> ForwardingAliasResponse:
    code = row.get("verification_code")
    link = row.get("verification_link")
    received_at = row.get("verification_received_at")
    verification: GmailVerificationState | None = None
    if code is not None or link is not None or received_at is not None:
        verification = GmailVerificationState(
            code=str(code) if code is not None else None,
            link=str(link) if link is not None else None,
            received_at=str(received_at) if received_at is not None else None,
        )
    return ForwardingAliasResponse(
        alias_email=str(row["alias_email"]),
        created_at=str(row["created_at"]),
        verification=verification,
    )


class SupabaseForwardingAliasStore:
    """Supabase PostgREST-backed store for ``public.forwarding_aliases`` using the service role."""

    def __init__(
        self,
        settings: SupabaseSettings,
        *,
        domain: str = DEFAULT_FORWARDING_DOMAIN,
        transport: httpx.BaseTransport | None = None,
        timeout_seconds: float = _DEFAULT_TIMEOUT_SECONDS,
        now_fn: Callable[[], dt.datetime] | None = None,
        token_fn: Callable[[], str] | None = None,
    ) -> None:
        self._base_url = settings.url.rstrip("/")
        self._service_role_key = settings.service_role_key
        self._domain = domain.strip().lower() or DEFAULT_FORWARDING_DOMAIN
        self._transport = transport
        self._timeout = httpx.Timeout(timeout_seconds)
        self._now_fn = now_fn or (lambda: dt.datetime.now(dt.timezone.utc))
        self._token_fn = token_fn or (lambda: secrets.token_hex(8))

    def _headers(self, *, prefer: str | None = None, json_body: bool = False) -> dict[str, str]:
        secret = self._service_role_key.get_secret_value()
        headers = {
            "apikey": secret,
            "Authorization": f"Bearer {secret}",
            "Accept": "application/json",
        }
        if json_body:
            headers["Content-Type"] = "application/json"
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        json_payload: dict[str, Any] | None = None,
        prefer: str | None = None,
    ) -> httpx.Response:
        url = f"{self._base_url}/rest/v1/{path.lstrip('/')}"
        try:
            with httpx.Client(transport=self._transport, timeout=self._timeout) as client:
                return client.request(
                    method,
                    url,
                    params=params,
                    json=json_payload,
                    headers=self._headers(prefer=prefer, json_body=json_payload is not None),
                )
        except httpx.HTTPError as exc:
            raise _unavailable_error() from exc

    def _decode_rows(self, response: httpx.Response) -> list[dict[str, Any]]:
        if response.status_code >= 400:
            _raise_for_postgrest_error(response)
        try:
            data = response.json()
        except ValueError as exc:
            raise _unavailable_error() from exc
        if isinstance(data, dict):
            return [data]
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict)]
        raise _unavailable_error()

    def _generate_candidate(self) -> tuple[str, str]:
        return build_forwarding_alias_candidate(self._domain, self._token_fn)

    def _fetch_active_row(self, owner_id: str) -> dict[str, Any] | None:
        response = self._request(
            "GET",
            "forwarding_aliases",
            params={
                "select": (
                    "owner_id,alias_local_part,alias_email,created_at,"
                    "verification_code,verification_link,verification_received_at"
                ),
                "owner_id": f"eq.{owner_id}",
                "is_active": "eq.true",
                "limit": "1",
            },
        )
        rows = self._decode_rows(response)
        return rows[0] if rows else None

    def get_or_create_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")

        existing = self._fetch_active_row(owner_id)
        if existing is not None:
            return _row_to_response(existing)

        for _ in range(_MAX_INSERT_ATTEMPTS):
            local_part, alias_email = self._generate_candidate()
            response = self._request(
                "POST",
                "forwarding_aliases",
                json_payload={
                    "owner_id": owner_id,
                    "alias_local_part": local_part,
                    "alias_email": alias_email,
                    "is_active": True,
                },
                prefer="return=representation",
            )
            if response.status_code == 409 and _extract_pg_code(response) == "23505":
                raced = self._fetch_active_row(owner_id)
                if raced is not None:
                    return _row_to_response(raced)
                continue
            rows = self._decode_rows(response)
            if rows:
                return _row_to_response(rows[0])
            raise _unavailable_error()

        raise _unavailable_error()

    def regenerate_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")

        for _ in range(_MAX_INSERT_ATTEMPTS):
            local_part, alias_email = self._generate_candidate()
            response = self._request(
                "POST",
                "rpc/regenerate_forwarding_alias",
                json_payload={
                    "p_owner_id": owner_id,
                    "p_alias_local_part": local_part,
                    "p_alias_email": alias_email,
                },
            )
            if response.status_code == 409 and _extract_pg_code(response) == "23505":
                continue
            rows = self._decode_rows(response)
            if rows:
                return _row_to_response(rows[0])
            raise _unavailable_error()

        raise _unavailable_error()

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse:
        if not owner_id:
            raise ValueError("owner_id is required")

        existing = self._fetch_active_row(owner_id)
        if existing is None:
            created = self.get_or_create_alias(owner_id)
            return ClearVerificationResponse(cleared=False, alias_email=created.alias_email)

        had_state = (
            existing.get("verification_code") is not None
            or existing.get("verification_link") is not None
            or existing.get("verification_received_at") is not None
        )
        if had_state:
            response = self._request(
                "PATCH",
                "forwarding_aliases",
                params={"owner_id": f"eq.{owner_id}", "is_active": "eq.true"},
                json_payload={
                    "verification_code": None,
                    "verification_link": None,
                    "verification_received_at": None,
                },
                prefer="return=representation",
            )
            self._decode_rows(response)

        return ClearVerificationResponse(
            cleared=had_state,
            alias_email=str(existing["alias_email"]),
        )

    def resolve_active_owner(self, recipient_email: str) -> str | None:
        normalized = normalize_email_address(recipient_email)
        if not normalized:
            return None

        response = self._request(
            "GET",
            "forwarding_aliases",
            params={
                "select": "owner_id",
                "alias_email": f"eq.{normalized}",
                "is_active": "eq.true",
                "limit": "1",
            },
        )
        rows = self._decode_rows(response)
        if not rows:
            return None
        owner_id = rows[0].get("owner_id")
        return str(owner_id) if owner_id is not None else None

    def store_verification(
        self,
        recipient_email: str,
        *,
        code: str | None,
        link: str | None,
    ) -> bool:
        normalized = normalize_email_address(recipient_email)
        if not normalized:
            return False

        now_iso = self._now_fn().isoformat()
        response = self._request(
            "PATCH",
            "forwarding_aliases",
            params={"alias_email": f"eq.{normalized}", "is_active": "eq.true"},
            json_payload={
                "verification_code": code,
                "verification_link": link,
                "verification_received_at": now_iso,
            },
            prefer="return=representation",
        )
        rows = self._decode_rows(response)
        return bool(rows)
