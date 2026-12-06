"""FastAPI router for Transport Recommendation endpoints."""

from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, Depends

from app.auth import AuthIdentity
from app.transport.schemas import TransportRecommendRequest, TransportRecommendResponse
from app.transport.service import TransportService


def build_transport_router(
    get_current_identity: Callable[..., AuthIdentity],
    transport_service: TransportService,
) -> APIRouter:
    router = APIRouter()

    @router.post("/transport/recommend", response_model=TransportRecommendResponse)
    async def recommend_transport(
        payload: TransportRecommendRequest,
        identity: AuthIdentity = Depends(get_current_identity),
    ) -> TransportRecommendResponse:
        return await transport_service.recommend(identity.user_id, payload)

    return router
