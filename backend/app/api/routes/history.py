import csv
import io
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.api.dependencies import SessionDep
from app.models import Check
from app.schemas.check import CheckRead

router = APIRouter(tags=["history"])


def filtered_checks(session, monitor_id, start, end, limit):
    query = select(Check)
    if monitor_id is not None:
        query = query.where(Check.monitor_id == monitor_id)
    try:
        if start:
            query = query.where(Check.checked_at >= _parse_timestamp(start))
        if end:
            query = query.where(Check.checked_at <= _parse_timestamp(end))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Dates must be ISO 8601 timestamps") from exc
    rows = session.scalars(query.order_by(Check.checked_at.desc()).limit(limit))
    return list(rows.all())


def _parse_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


@router.get("/api/history", response_model=list[CheckRead])
def history(
    session: SessionDep,
    monitor_id: int | None = None,
    start: str | None = None,
    end: str | None = None,
    limit: int = Query(default=200, ge=1, le=2000),
) -> list[CheckRead]:
    return filtered_checks(session, monitor_id, start, end, limit)


@router.get("/api/exports/csv")
def export_csv(
    session: SessionDep,
    monitor_id: int | None = None,
    start: str | None = None,
    end: str | None = None,
    limit: int = Query(default=10000, ge=1, le=50000),
):
    rows = filtered_checks(session, monitor_id, start, end, limit)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(
        [
            "id",
            "monitor_id",
            "status_code",
            "latency_ms",
            "response_received",
            "error",
            "checked_at",
        ]
    )
    for row in rows:
        writer.writerow(
            [
                row.id,
                row.monitor_id,
                row.status_code if row.status_code is not None else "",
                row.latency_ms if row.latency_ms is not None else "",
                row.success,
                row.error_message or "",
                row.checked_at.isoformat(),
            ]
        )
    from fastapi.responses import Response

    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=devpulse-history.csv"},
    )
