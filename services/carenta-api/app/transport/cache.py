"""In-process TTL cache for road route metrics (~100 m grid + 15-minute bucket)."""

from __future__ import annotations

import datetime as dt
import threading
from collections import OrderedDict
from collections.abc import Callable

from app.transport.schemas import TransportPoint, TransportRouteMetric

Clock = Callable[[], dt.datetime]


def _default_clock() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _to_utc(value: dt.datetime) -> dt.datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=dt.timezone.utc)
    return value.astimezone(dt.timezone.utc)


class RouteMetricCache:
    """Thread-safe bounded in-process TTL cache for RoutingProvider.route_motorcycle."""

    def __init__(
        self,
        *,
        ttl_seconds: int = 900,
        max_entries: int = 512,
        clock: Clock | None = None,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._clock: Clock = clock or _default_clock
        self._lock = threading.Lock()
        self._entries: OrderedDict[tuple[object, ...], tuple[float, TransportRouteMetric]] = (
            OrderedDict()
        )

    def _build_key(
        self,
        provider_mode: str,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None,
    ) -> tuple[object, ...]:
        reference_dt = _to_utc(departure_time if departure_time is not None else self._clock())
        bucket = int(reference_dt.timestamp()) // self._ttl_seconds
        return (
            provider_mode,
            round(origin.lat, 3),
            round(origin.lng, 3),
            round(destination.lat, 3),
            round(destination.lng, 3),
            bucket,
        )

    def get(
        self,
        provider_mode: str,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None,
    ) -> TransportRouteMetric | None:
        key = self._build_key(provider_mode, origin, destination, departure_time)
        now_ts = _to_utc(self._clock()).timestamp()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            expires_at, metric = entry
            if now_ts >= expires_at:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return metric

    def set(
        self,
        provider_mode: str,
        origin: TransportPoint,
        destination: TransportPoint,
        departure_time: dt.datetime | None,
        metric: TransportRouteMetric,
    ) -> None:
        key = self._build_key(provider_mode, origin, destination, departure_time)
        now_ts = _to_utc(self._clock()).timestamp()
        expires_at = now_ts + self._ttl_seconds
        with self._lock:
            self._entries[key] = (expires_at, metric)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)
