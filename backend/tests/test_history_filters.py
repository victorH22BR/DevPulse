from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api.routes.history import export_csv, filtered_checks
from app.database.base import Base
from app.models import Check, Monitor


@contextmanager
def create_session() -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as session:
            yield session
    finally:
        engine.dispose()


def add_check(session: Session, checked_at: datetime, latency_ms: float | None) -> Check:
    monitor = Monitor(
        name="UTC test monitor",
        url="https://example.com/health",
        method="GET",
        interval_seconds=60,
        timeout_seconds=10,
        enabled=True,
        current_status="ONLINE",
    )
    session.add(monitor)
    session.flush()
    check = Check(
        monitor_id=monitor.id,
        status_code=200,
        latency_ms=latency_ms,
        success=True,
        checked_at=checked_at,
    )
    session.add(check)
    session.commit()
    return check


def test_filter_normalizes_offset_timestamps_to_utc():
    with create_session() as session:
        check = add_check(session, datetime(2026, 11, 26, 17, tzinfo=UTC), 0.0)

        rows = filtered_checks(
            session,
            check.monitor_id,
            "2026-11-26T12:00:00-05:00",
            "2026-11-26T12:00:00-05:00",
            100,
        )

        assert [row.id for row in rows] == [check.id]


def test_csv_preserves_zero_millisecond_latency():
    with create_session() as session:
        add_check(session, datetime(2026, 11, 26, 17, tzinfo=UTC), 0.0)

        response = export_csv(session, None, None, None, 10000)

        assert ",200,0.0,True," in response.body.decode()
