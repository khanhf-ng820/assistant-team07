"""FastAPI router for Transport Recommendation endpoints."""

from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, Depends, Query

from app.auth import AuthIdentity
from app.transport.schemas import (
    TransportAutocompleteResponse,
    TransportPlaceDetail,
    TransportRecommendRequest,
    TransportRecommendResponse,
)
from app.transport.service import TransportService


def build_transport_router(
    get_current_identity: Callable[..., AuthIdentity],
    transport_service: TransportService,
) -> APIRouter:
    router = APIRouter()

    @router.get("/transport/autocomplete", response_model=TransportAutocompleteResponse)
    async def autocomplete_transport_places(
        q: str = Query(..., min_length=2, max_length=200, description="Vietnamese address or POI query"),
        _identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransportAutocompleteResponse:
        return await transport_service.autocomplete(q)

    @router.get("/transport/place", response_model=TransportPlaceDetail)
    async def get_transport_place_detail(
        ref_id: str = Query(..., min_length=1, max_length=300, description="VietMap/Mock place reference ID"),
        _identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransportPlaceDetail:
        return await transport_service.place_detail(ref_id)

    @router.post("/transport/recommend", response_model=TransportRecommendResponse)
    async def recommend_transport(
        payload: TransportRecommendRequest,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransportRecommendResponse:
        return await transport_service.recommend(identity.user_id, payload)

    return router
