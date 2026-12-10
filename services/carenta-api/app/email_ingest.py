"""Opaque Forwarding Alias management and Gmail verification email webhook (#145)."""

from __future__ import annotations

import datetime as dt
import hmac
import html
import re
import secrets
import threading
from collections.abc import Callable
from dataclasses import dataclass
from email.utils import parseaddr
from typing import Protocol

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.auth import AuthIdentity
from app.errors import ApiHttpError
from app.settings import DEFAULT_FORWARDING_DOMAIN

GMAIL_FORWARDING_SENDER = "forwarding-noreply@google.com"

_GMAIL_LINK_RE = re.compile(
    r"https://(?:mail-settings|isolated\.mail|mail)\.google\.com/mail/[^\s\"'<>]+",
    re.IGNORECASE,
)
_GMAIL_CODE_RE = re.compile(
    r"(?:confirmation\s*code|mã\s*xác\s*nhận|verification\s*code)\s*[:#-]?\s*(\d{6,12})"
    r"|#(\d{6,12})\b",
    re.IGNORECASE,
)
_GMAIL_STANDALONE_CODE_RE = re.compile(r"\b(\d{8,10})\b")
_HTML_TAG_RE = re.compile(r"<[^>]+>")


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


class EmailWebhookPayload(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    to: str
    from_address: str = Field(alias="from")
    subject: str = ""
    date: str | None = None
    message_id: str | None = None
    html_body: str | None = None
    text_body: str | None = None


class EmailWebhookResponse(BaseModel):
    status: str
    reason: str | None = None


class EmailParserProtocol(Protocol):
    """Optional downstream parser seam (used in #147); never invoked for ignored or verification mail."""

    async def parse(self, payload: EmailWebhookPayload, owner_id: str) -> None: ...


@dataclass
class _AliasRecord:
    owner_id: str
    alias_local_part: str
    alias_email: str
    created_at: dt.datetime
    is_active: bool = True
    revoked_at: dt.datetime | None = None
    verification_code: str | None = None
    verification_link: str | None = None
    verification_received_at: dt.datetime | None = None

    def to_response(self) -> ForwardingAliasResponse:
        verification: GmailVerificationState | None = None
        if (
            self.verification_code is not None
            or self.verification_link is not None
            or self.verification_received_at is not None
        ):
            verification = GmailVerificationState(
                code=self.verification_code,
                link=self.verification_link,
                received_at=(
                    self.verification_received_at.isoformat()
                    if self.verification_received_at is not None
                    else None
                ),
            )
        return ForwardingAliasResponse(
            alias_email=self.alias_email,
            created_at=self.created_at.isoformat(),
            verification=verification,
        )


def normalize_email_address(raw: str) -> str:
    """Extract and lowercase the bare email address from an RFC 5322 address header."""
    _, addr = parseaddr((raw or "").strip())
    return addr.strip().lower()


def extract_gmail_verification(
    subject: str,
    html_body: str | None,
    text_body: str | None,
) -> tuple[str | None, str | None]:
    """Extract Gmail forwarding confirmation (code, link) from body/subject without retaining raw text."""
    pieces: list[str] = [subject or ""]
    if text_body:
        pieces.append(text_body)
    if html_body:
        stripped = _HTML_TAG_RE.sub(" ", html.unescape(html_body))
        pieces.append(stripped)
    combined = "\n".join(pieces)

    link_match = _GMAIL_LINK_RE.search(combined)
    link = link_match.group(0).rstrip(".,);") if link_match else None

    code: str | None = None
    code_match = _GMAIL_CODE_RE.search(combined)
    if code_match:
        code = code_match.group(1) or code_match.group(2)
    else:
        standalone = _GMAIL_STANDALONE_CODE_RE.search(combined)
        if standalone:
            code = standalone.group(1)

    return code, link


def verify_email_webhook_secret(
    configured_secret: SecretStr | None,
    provided_secret: str | None,
) -> None:
    """Verify X-Webhook-Secret using constant-time comparison; fail closed if unconfigured."""
    if configured_secret is None:
        raise ApiHttpError(
            503,
            "EMAIL_WEBHOOK_SECRET_UNCONFIGURED",
            "Email webhook secret is not configured.",
        )
    expected = configured_secret.get_secret_value()
    candidate = (provided_secret or "").strip()
    if not candidate or not hmac.compare_digest(candidate, expected):
        raise ApiHttpError(
            403,
            "EMAIL_WEBHOOK_FORBIDDEN",
            "Invalid or missing webhook secret.",
        )


class InMemoryForwardingAliasStore:
    """Thread-safe in-memory store for opaque Forwarding Aliases and transient verification state."""

    def __init__(
        self,
        *,
        domain: str = DEFAULT_FORWARDING_DOMAIN,
        now_fn: Callable[[], dt.datetime] | None = None,
    ) -> None:
        self._domain = domain.strip().lower() or DEFAULT_FORWARDING_DOMAIN
        self._now_fn = now_fn or (lambda: dt.datetime.now(dt.timezone.utc))
        self._lock = threading.Lock()
        self._active_by_owner: dict[str, _AliasRecord] = {}
        self._active_by_email: dict[str, _AliasRecord] = {}

    def _generate_unique_record(self, owner_id: str, now: dt.datetime) -> _AliasRecord:
        while True:
            local_part = f"carenta-{secrets.token_hex(8)}"
            alias_email = f"{local_part}@{self._domain}".lower()
            if alias_email not in self._active_by_email:
                return _AliasRecord(
                    owner_id=owner_id,
                    alias_local_part=local_part,
                    alias_email=alias_email,
                    created_at=now,
                )

    def get_or_create_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            existing = self._active_by_owner.get(owner_id)
            if existing is not None:
                return existing.to_response()
            now = self._now_fn()
            record = self._generate_unique_record(owner_id, now)
            self._active_by_owner[owner_id] = record
            self._active_by_email[record.alias_email] = record
            return record.to_response()

    def regenerate_alias(self, owner_id: str) -> ForwardingAliasResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            now = self._now_fn()
            previous = self._active_by_owner.pop(owner_id, None)
            if previous is not None:
                previous.is_active = False
                previous.revoked_at = now
                previous.verification_code = None
                previous.verification_link = None
                previous.verification_received_at = None
                self._active_by_email.pop(previous.alias_email, None)

            record = self._generate_unique_record(owner_id, now)
            self._active_by_owner[owner_id] = record
            self._active_by_email[record.alias_email] = record
            return record.to_response()

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse:
        if not owner_id:
            raise ValueError("owner_id is required")
        with self._lock:
            record = self._active_by_owner.get(owner_id)
            if record is None:
                now = self._now_fn()
                record = self._generate_unique_record(owner_id, now)
                self._active_by_owner[owner_id] = record
                self._active_by_email[record.alias_email] = record
                return ClearVerificationResponse(cleared=False, alias_email=record.alias_email)

            had_state = (
                record.verification_code is not None
                or record.verification_link is not None
                or record.verification_received_at is not None
            )
            record.verification_code = None
            record.verification_link = None
            record.verification_received_at = None
            return ClearVerificationResponse(cleared=had_state, alias_email=record.alias_email)

    def resolve_active_owner(self, recipient_email: str) -> str | None:
        normalized = normalize_email_address(recipient_email)
        if not normalized:
            return None
        with self._lock:
            record = self._active_by_email.get(normalized)
            if record is None or not record.is_active:
                return None
            return record.owner_id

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
        with self._lock:
            record = self._active_by_email.get(normalized)
            if record is None or not record.is_active:
                return False
            record.verification_code = code
            record.verification_link = link
            record.verification_received_at = self._now_fn()
            return True


class EmailIngestService:
    """Coordinates Forwarding Alias lifecycle and inbound webhook routing."""

    def __init__(
        self,
        *,
        store: InMemoryForwardingAliasStore,
        webhook_secret: SecretStr | None,
        email_parser: EmailParserProtocol | None = None,
    ) -> None:
        self._store = store
        self._webhook_secret = webhook_secret
        self._email_parser = email_parser

    def get_forwarding_alias(self, owner_id: str) -> ForwardingAliasResponse:
        return self._store.get_or_create_alias(owner_id)

    def regenerate_forwarding_alias(self, owner_id: str) -> ForwardingAliasResponse:
        return self._store.regenerate_alias(owner_id)

    def clear_verification(self, owner_id: str) -> ClearVerificationResponse:
        return self._store.clear_verification(owner_id)

    async def handle_webhook(
        self,
        payload: EmailWebhookPayload,
        provided_secret: str | None,
    ) -> EmailWebhookResponse:
        verify_email_webhook_secret(self._webhook_secret, provided_secret)

        owner_id = self._store.resolve_active_owner(payload.to)
        if owner_id is None:
            return EmailWebhookResponse(status="ignored", reason="unknown_alias")

        sender = normalize_email_address(payload.from_address)
        if sender == GMAIL_FORWARDING_SENDER:
            code, link = extract_gmail_verification(
                payload.subject,
                payload.html_body,
                payload.text_body,
            )
            self._store.store_verification(payload.to, code=code, link=link)
            return EmailWebhookResponse(status="verification_stored", reason="gmail_verification")

        # Non-verification / non-Shopee short-circuit before any LLM parser (#145).
        return EmailWebhookResponse(status="ignored", reason="non_shopee_non_verification")


def build_email_ingest_router(
    get_current_identity: Callable[..., AuthIdentity],
    service: EmailIngestService,
) -> APIRouter:
    router = APIRouter()

    @router.get("/ingest/forwarding-alias", response_model=ForwardingAliasResponse)
    def get_forwarding_alias(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ForwardingAliasResponse:
        return service.get_forwarding_alias(identity.user_id)

    @router.post("/ingest/forwarding-alias/regenerate", response_model=ForwardingAliasResponse)
    def regenerate_forwarding_alias(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ForwardingAliasResponse:
        return service.regenerate_forwarding_alias(identity.user_id)

    @router.delete("/ingest/forwarding-alias/verification", response_model=ClearVerificationResponse)
    def clear_forwarding_verification(
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> ClearVerificationResponse:
        return service.clear_verification(identity.user_id)

    @router.post("/ingest/email-webhook", response_model=EmailWebhookResponse)
    async def receive_email_webhook(
        payload: EmailWebhookPayload,
        x_webhook_secret: str | None = Header(default=None, alias="X-Webhook-Secret"),
    ) -> EmailWebhookResponse:
        return await service.handle_webhook(payload, x_webhook_secret)

    return router
