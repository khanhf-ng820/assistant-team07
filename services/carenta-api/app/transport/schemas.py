"""Pydantic v2 contracts for CARENTA Transport Recommendation."""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class TransportPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lat: float = Field(ge=-90.0, le=90.0, description="Latitude in decimal degrees")
    lng: float = Field(ge=-180.0, le=180.0, description="Longitude in decimal degrees")
    label: str | None = Field(default=None, max_length=200, description="Optional place label")


class TransportRecommendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    origin: TransportPoint
    destination: TransportPoint
    departure_time: dt.datetime | None = None
    is_student: bool = True
    has_bus_monthly_pass: bool = False
    has_metro_monthly_pass: bool = False
    is_raining: bool = False
    is_urgent: bool = False


class TransportPlaceSuggestion(BaseModel):
    ref_id: str
    name: str
    address: str
    lat: float | None = None
    lng: float | None = None


class TransportAutocompleteResponse(BaseModel):
    items: list[TransportPlaceSuggestion]
    provider_mode: Literal["mock", "vietmap"]


class TransportPlaceDetail(BaseModel):
    ref_id: str
    name: str
    address: str
    lat: float
    lng: float


class TransportRouteMetric(BaseModel):
    distance_meters: int = Field(ge=0)
    duration_minutes: int = Field(ge=0)
    congestion_level: Literal["low", "moderate", "heavy", "unknown"] = "unknown"
    has_toll: bool = False


class TransitLeg(BaseModel):
    mode: Literal["walk", "bus", "metro"]
    instruction: str
    distance_meters: int = Field(ge=0)
    duration_minutes: int = Field(ge=0)
    route_code: str | None = None
    from_stop: str | None = None
    to_stop: str | None = None


class FareEstimate(BaseModel):
    min_vnd: int = Field(ge=0)
    max_vnd: int = Field(ge=0)
    is_exact: bool
    currency: Literal["VND"] = "VND"


class TransportOption(BaseModel):
    id: str
    mode: Literal["walk", "bus", "metro", "ride_hail"]
    provider: str
    title: str
    distance_meters: int = Field(ge=0)
    duration_minutes: int = Field(ge=0)
    fare: FareEstimate
    budget_fit: Literal["within_budget", "over_budget"]
    budget_impact_percent: int = Field(ge=0)
    savings_vs_fastest_vnd: int = Field(ge=0)
    badges: list[Literal["cheapest", "fastest", "recommended"]]
    warnings: list[str]
    legs: list[TransitLeg]


class TransportBudgetContext(BaseModel):
    safe_to_spend_vnd: int
    remaining_today_vnd: int
    daily_budget_vnd: int
    is_period_exhausted: bool


class TransportAiRecommendation(BaseModel):
    summary: str
    fallback_used: bool
    recommended_option_id: str | None = None


class TransportRecommendResponse(BaseModel):
    origin: TransportPoint
    destination: TransportPoint
    straight_line_distance_meters: int = Field(ge=0)
    budget_context: TransportBudgetContext
    options: list[TransportOption]
    recommendation: TransportAiRecommendation
    pricing_disclaimer: str
    provider_mode: Literal["mock", "vietmap"]
    transit_notice: str | None = None
