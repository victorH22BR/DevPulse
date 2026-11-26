from datetime import UTC, datetime

from fastapi import APIRouter, Query
from sqlalchemy import select

from app.api.dependencies import SessionDep
from app.models import Incident, Monitor

router = APIRouter(prefix="/api/incidents", tags=["incidents"])


def _list_incidents(session, active_only: bool, limit: int) -> list[dict]:
    query = (
        select(Incident, Monitor.name)
        .join(Monitor)
        .order_by(Incident.started_at.desc())
        .limit(limit)
    )
    if active_only:
        query = query.where(Incident.resolved_at.is_(None))
    rows = session.execute(query).all()
    now = datetime.now(UTC)

    def utc(value: datetime) -> datetime:
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)

    return [
        {
            "id": incident.id,
            "monitor_id": incident.monitor_id,
            "monitor_name": name,
            "started_at": incident.started_at,
            "resolved_at": incident.resolved_at,
            "duration_seconds": int(
                (utc(incident.resolved_at or now) - utc(incident.started_at)).total_seconds()
            ),
            "message": incident.message,
        }
        for incident, name in rows
    ]


@router.get("")
def list_incidents(
    session: SessionDep,
    active_only: bool = False,
    limit: int = Query(default=100, ge=1, le=1000),
) -> list[dict]:
    return _list_incidents(session, active_only, limit)
