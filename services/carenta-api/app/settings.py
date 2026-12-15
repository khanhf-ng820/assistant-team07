"""Server-side Supabase configuration.

Secrets are read from the backend process environment only (for example
``services/carenta-api/.env`` loaded with ``uv run --env-file``). They are
wrapped in ``SecretStr`` so they never appear in ``repr``, logs or responses.
The service-role key bypasses row-level security; it must never be copied into
``apps/mobile`` or any ``EXPO_PUBLIC_*`` variable.
"""

import datetime as dt
import os
from collections.abc import Mapping
from dataclasses import dataclass

from pydantic import SecretStr

_REQUIRED = ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY")
_TRUTHY = frozenset({"1", "true", "yes", "on"})
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_GEMINI_TIMEOUT_MS = 20_000


@dataclass(frozen=True)
class SupabaseSettings:
    url: str
    anon_key: SecretStr
    service_role_key: SecretStr


@dataclass(frozen=True)
class SchedulerSettings:
    """Configuration for the in-process background scheduler and cron endpoints."""

    enabled: bool = False
    poll_interval_seconds: float = 60.0
    evening_reminder_time: dt.time = dt.time(20, 0)
    habit_analysis_time: dt.time = dt.time(7, 30)
    scheduler_secret: SecretStr | None = None


def _parse_hhmm(raw: str, var_name: str, default: dt.time) -> dt.time:
    cleaned = raw.strip()
    if not cleaned:
        return default
    parts = cleaned.split(":")
    if len(parts) != 2 or not all(p.isdigit() for p in parts):
        raise ValueError(f"{var_name} must use HH:MM 24-hour format.")
    hour, minute = int(parts[0]), int(parts[1])
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError(f"{var_name} has an out-of-range hour or minute.")
    return dt.time(hour, minute)


def load_scheduler_settings(
    environ: Mapping[str, str] | None = None,
) -> SchedulerSettings:
    """Load in-process scheduler settings from environment variables."""
    env = os.environ if environ is None else environ
    enabled = env.get("CARENTA_SCHEDULER_ENABLED", "").strip().lower() in _TRUTHY

    raw_poll = env.get("CARENTA_SCHEDULER_POLL_SECONDS", "").strip()
    if raw_poll:
        try:
            poll_interval_seconds = float(raw_poll)
        except ValueError as exc:
            raise ValueError("CARENTA_SCHEDULER_POLL_SECONDS must be a positive number.") from exc
        if poll_interval_seconds <= 0:
            raise ValueError("CARENTA_SCHEDULER_POLL_SECONDS must be greater than zero.")
    else:
        poll_interval_seconds = 60.0

    evening_reminder_time = _parse_hhmm(
        env.get("CARENTA_EVENING_REMINDER_TIME", ""),
        "CARENTA_EVENING_REMINDER_TIME",
        dt.time(20, 0),
    )
    habit_analysis_time = _parse_hhmm(
        env.get("CARENTA_HABIT_ANALYSIS_TIME", ""),
        "CARENTA_HABIT_ANALYSIS_TIME",
        dt.time(7, 30),
    )

    raw_secret = env.get("CARENTA_SCHEDULER_SECRET", "").strip()
    scheduler_secret = SecretStr(raw_secret) if raw_secret else None

    return SchedulerSettings(
        enabled=enabled,
        poll_interval_seconds=poll_interval_seconds,
        evening_reminder_time=evening_reminder_time,
        habit_analysis_time=habit_analysis_time,
        scheduler_secret=scheduler_secret,
    )


@dataclass(frozen=True)
class GeminiSettings:
    """Backend-only Gemini configuration with secret-wrapped API key."""

    api_key: SecretStr
    model: str = DEFAULT_GEMINI_MODEL
    timeout_ms: int = DEFAULT_GEMINI_TIMEOUT_MS


def has_supabase_db_keys(environ: Mapping[str, str] | None = None) -> bool:
    """Return True when any Supabase DB/admin key is configured (excluding JWT-only SUPABASE_URL)."""
    env = os.environ if environ is None else environ
    return bool(
        env.get("SUPABASE_ANON_KEY", "").strip()
        or env.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    )


def load_supabase_settings(environ: Mapping[str, str] | None = None) -> SupabaseSettings | None:
    """Return full Supabase DB/admin settings, or ``None`` when unconfigured.

    This loader is strictly for future server-side Supabase DB/admin clients that
    require all three variables (``SUPABASE_URL``, ``SUPABASE_ANON_KEY``, and
    ``SUPABASE_SERVICE_ROLE_KEY``). FastAPI JWT-only authentication does not
    call this helper: ``app.auth.load_auth_config()`` verifies Bearer JWTs with
    ``SUPABASE_URL`` (or ``SUPABASE_JWT_SECRET``) alone.

    A partial configuration is rejected so a missing DB/admin key is noticed at
    start-up rather than on the first database request. Error messages name
    variables, never their values.
    """
    env = os.environ if environ is None else environ
    values = {name: env.get(name, "").strip() for name in _REQUIRED}
    if not any(values.values()):
        return None

    missing = [name for name, value in values.items() if not value]
    if missing:
        raise ValueError(f"Missing Supabase setting(s): {', '.join(missing)}")
    if not values["SUPABASE_URL"].startswith("https://"):
        raise ValueError("SUPABASE_URL must start with https://")

    return SupabaseSettings(
        url=values["SUPABASE_URL"],
        anon_key=SecretStr(values["SUPABASE_ANON_KEY"]),
        service_role_key=SecretStr(values["SUPABASE_SERVICE_ROLE_KEY"]),
    )


def load_gemini_settings(environ: Mapping[str, str] | None = None) -> GeminiSettings | None:
    """Return Gemini Voice Capture settings, or ``None`` when ``GEMINI_API_KEY`` is unset.

    ``GEMINI_API_KEY`` is wrapped in ``SecretStr`` and must never be copied into
    ``apps/mobile`` or any ``EXPO_PUBLIC_*`` variable.
    """
    env = os.environ if environ is None else environ
    api_key = env.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    if "CARENTA_GEMINI_MODEL" in env:
        model = env["CARENTA_GEMINI_MODEL"].strip()
        if not model:
            raise ValueError("CARENTA_GEMINI_MODEL must not be empty when GEMINI_API_KEY is set.")
    else:
        model = DEFAULT_GEMINI_MODEL

    return GeminiSettings(
        api_key=SecretStr(api_key),
        model=model,
        timeout_ms=DEFAULT_GEMINI_TIMEOUT_MS,
    )


def load_report_coach_enabled(environ: Mapping[str, str] | None = None) -> bool:
    """Return True only when GEMINI_REPORT_COACH_ENABLED explicitly opts into LLM report coaching."""
    env = os.environ if environ is None else environ
    return env.get("GEMINI_REPORT_COACH_ENABLED", "").strip().lower() in _TRUTHY


DEFAULT_VIETMAP_BASE_URL = "https://maps.vietmap.vn/api"
DEFAULT_VIETMAP_TIMEOUT_MS = 8_000


@dataclass(frozen=True)
class VietMapSettings:
    """Backend-only VietMap Maps API v4 configuration with secret-wrapped API key."""

    api_key: SecretStr
    base_url: str = DEFAULT_VIETMAP_BASE_URL
    timeout_ms: int = DEFAULT_VIETMAP_TIMEOUT_MS


def load_vietmap_settings(environ: Mapping[str, str] | None = None) -> VietMapSettings | None:
    """Return VietMap v4 settings, or ``None`` when ``VIETMAP_API_KEY`` is unset."""
    env = os.environ if environ is None else environ
    api_key = env.get("VIETMAP_API_KEY", "").strip()
    if not api_key:
        return None

    base_url = env.get("VIETMAP_BASE_URL", "").strip() or DEFAULT_VIETMAP_BASE_URL
    return VietMapSettings(
        api_key=SecretStr(api_key),
        base_url=base_url.rstrip("/"),
        timeout_ms=DEFAULT_VIETMAP_TIMEOUT_MS,
    )


DEFAULT_FORWARDING_DOMAIN = "ingest.carenta.app"


@dataclass(frozen=True)
class EmailIngestSettings:
    """Backend-only configuration for Forwarding Alias generation and webhook verification."""

    webhook_secret: SecretStr | None = None
    forwarding_domain: str = DEFAULT_FORWARDING_DOMAIN


def load_email_ingest_settings(
    environ: Mapping[str, str] | None = None,
) -> EmailIngestSettings:
    """Load email-forwarding ingest settings from environment variables."""
    env = os.environ if environ is None else environ
    raw_secret = env.get("CARENTA_EMAIL_WEBHOOK_SECRET", "").strip()
    webhook_secret = SecretStr(raw_secret) if raw_secret else None

    raw_domain = env.get("CARENTA_FORWARDING_DOMAIN", "").strip().lower()
    if "CARENTA_FORWARDING_DOMAIN" in env and not raw_domain:
        raise ValueError("CARENTA_FORWARDING_DOMAIN must not be empty when set.")
    forwarding_domain = raw_domain or DEFAULT_FORWARDING_DOMAIN

    return EmailIngestSettings(
        webhook_secret=webhook_secret,
        forwarding_domain=forwarding_domain,
    )
