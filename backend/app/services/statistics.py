from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Check, Incident, Monitor


def dashboard_data(session: Session) -> dict:
    monitors = session.scalars(select(Monitor).order_by(Monitor.created_at.desc())).all()
    count = len(monitors)
    online = sum(m.current_status == "ONLINE" for m in monitors)
    offline = sum(m.current_status == "OFFLINE" for m in monitors)
    latency = session.scalar(
        select(func.avg(Check.latency_ms)).where(Check.latency_ms.is_not(None))
    )
    available = session.scalar(select(func.count(Check.id)).where(Check.success.is_(True))) or 0
    total = session.scalar(select(func.count(Check.id))) or 0
    uptime = round(available * 100 / total, 2) if total else None
    since = datetime.now(UTC) - timedelta(hours=24)
    checks = (
        session.scalars(
            select(Check)
            .where(Check.checked_at >= since)
            .order_by(Check.checked_at.asc())
            .limit(1000)
        )
    ).all()
    recent_incidents = (
        session.scalars(select(Incident).order_by(Incident.started_at.desc()).limit(5))
    ).all()
    return {
        "total_monitors": count,
        "online_monitors": online,
        "offline_monitors": offline,
        "degraded_monitors": sum(m.current_status == "DEGRADED" for m in monitors),
        "unknown_monitors": sum(m.current_status == "UNKNOWN" for m in monitors),
        "average_uptime": uptime,
        "average_latency_ms": round(float(latency), 2) if latency is not None else None,
        "monitors": monitors,
        "latency_history": checks,
        "recent_incidents": recent_incidents,
    }
