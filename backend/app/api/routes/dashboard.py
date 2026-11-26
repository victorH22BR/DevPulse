from fastapi import APIRouter

from app.api.dependencies import SessionDep
from app.services.statistics import dashboard_data

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("")
def dashboard(session: SessionDep) -> dict:
    data = dashboard_data(session)
    monitors = data.pop("monitors")
    checks = data.pop("latency_history")
    incidents = data.pop("recent_incidents")
    data["monitors"] = [
        {
            "id": m.id,
            "name": m.name,
            "url": m.url,
            "method": m.method,
            "interval_seconds": m.interval_seconds,
            "timeout_seconds": m.timeout_seconds,
            "enabled": m.enabled,
            "created_at": m.created_at,
            "last_checked_at": m.last_checked_at,
            "last_latency_ms": m.last_latency_ms,
            "current_status": m.current_status,
        }
        for m in monitors
    ]
    data["latency_history"] = [
        {
            "monitor_id": c.monitor_id,
            "latency_ms": c.latency_ms,
            "status_code": c.status_code,
            "checked_at": c.checked_at,
        }
        for c in checks
    ]
    data["recent_incidents"] = [
        {
            "id": i.id,
            "monitor_id": i.monitor_id,
            "started_at": i.started_at,
            "resolved_at": i.resolved_at,
            "message": i.message,
        }
        for i in incidents
    ]
    return data
