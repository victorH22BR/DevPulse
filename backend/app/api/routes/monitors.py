import asyncio
from threading import Lock

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import func, select

from app.core.config import get_settings
from app.database.connection import SessionLocal
from app.models import Monitor
from app.schemas.check import CheckRead
from app.schemas.monitor import MonitorCreate, MonitorRead, MonitorUpdate
from app.services.monitoring import MonitorTarget, run_check
from app.services.url_safety import UnsafeTarget, resolve_public_target

router = APIRouter(prefix="/api/monitors", tags=["monitors"])
_create_lock = Lock()


def get_monitor(session, monitor_id: int) -> Monitor:
    monitor = session.get(Monitor, monitor_id)
    if monitor is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    return monitor


@router.get("", response_model=list[MonitorRead])
def list_monitors() -> list[MonitorRead]:
    with SessionLocal() as session:
        rows = session.scalars(select(Monitor).order_by(Monitor.created_at.desc())).all()
        return [MonitorRead.model_validate(row) for row in rows]


@router.post("", response_model=MonitorRead, status_code=status.HTTP_201_CREATED)
def create_monitor(payload: MonitorCreate) -> MonitorRead:
    try:
        asyncio.run(resolve_public_target(payload.url))
    except UnsafeTarget as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    with _create_lock, SessionLocal() as session:
        monitor_count = session.scalar(select(func.count()).select_from(Monitor)) or 0
        if monitor_count >= get_settings().max_monitors:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Monitor limit reached ({get_settings().max_monitors})",
            )
        monitor = Monitor(**payload.model_dump())
        session.add(monitor)
        session.commit()
        session.refresh(monitor)
        return MonitorRead.model_validate(monitor)


@router.get("/{monitor_id}", response_model=MonitorRead)
def read_monitor(monitor_id: int) -> MonitorRead:
    with SessionLocal() as session:
        return MonitorRead.model_validate(get_monitor(session, monitor_id))


@router.patch("/{monitor_id}", response_model=MonitorRead)
def update_monitor(monitor_id: int, payload: MonitorUpdate) -> MonitorRead:
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("url") is not None:
        try:
            asyncio.run(resolve_public_target(changes["url"]))
        except UnsafeTarget as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    with SessionLocal() as session:
        monitor = get_monitor(session, monitor_id)
        for key, value in changes.items():
            setattr(monitor, key, value)
        session.commit()
        session.refresh(monitor)
        return MonitorRead.model_validate(monitor)


@router.delete("/{monitor_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_monitor(monitor_id: int) -> Response:
    with SessionLocal() as session:
        monitor = get_monitor(session, monitor_id)
        session.delete(monitor)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _target(monitor_id: int) -> MonitorTarget:
    with SessionLocal() as session:
        monitor = get_monitor(session, monitor_id)
        return MonitorTarget(
            monitor.id,
            monitor.url,
            monitor.method,
            monitor.timeout_seconds,
            monitor.interval_seconds,
            monitor.last_checked_at,
        )


@router.post("/{monitor_id}/check", response_model=CheckRead)
async def check_monitor(monitor_id: int) -> CheckRead:
    target = await asyncio.to_thread(_target, monitor_id)
    check = await run_check(target)
    if check is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    return check


def _monitor_checks(monitor_id: int, start, end, limit):
    from app.api.routes.history import filtered_checks

    with SessionLocal() as session:
        get_monitor(session, monitor_id)
        return filtered_checks(session, monitor_id, start, end, limit)


@router.get("/{monitor_id}/checks", response_model=list[CheckRead])
def monitor_checks(
    monitor_id: int,
    start: str | None = None,
    end: str | None = None,
    limit: int = Query(default=100, ge=1, le=2000),
) -> list[CheckRead]:
    return _monitor_checks(monitor_id, start, end, limit)
