from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.models import Check, Incident, Monitor
from app.services import monitoring


@pytest.fixture
def session_factory(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(monitoring, "SessionLocal", factory)
    yield factory
    engine.dispose()


def create_monitor(session_factory, *, enabled: bool = True) -> Monitor:
    with session_factory() as session:
        monitor = Monitor(
            name="Concurrency test",
            url="https://example.com/health",
            method="GET",
            interval_seconds=60,
            timeout_seconds=5,
            enabled=enabled,
            current_status="UNKNOWN",
        )
        session.add(monitor)
        session.commit()
        return monitor


def test_paused_scheduled_monitor_is_not_current(session_factory):
    monitor = create_monitor(session_factory, enabled=False)
    target = monitoring.MonitorTarget(
        monitor.id,
        monitor.url,
        monitor.method,
        monitor.timeout_seconds,
        monitor.interval_seconds,
        None,
        scheduled=True,
    )
    assert monitoring._scheduled_target_is_current(target) is False


def test_result_from_check_paused_in_flight_is_discarded(session_factory):
    monitor = create_monitor(session_factory, enabled=False)
    target = monitoring.MonitorTarget(
        monitor.id,
        monitor.url,
        monitor.method,
        monitor.timeout_seconds,
        monitor.interval_seconds,
        None,
        scheduled=True,
    )
    result = monitoring._record_check(
        target, datetime(2026, 11, 26, 12, tzinfo=UTC), 200, 12.5, None
    )

    assert result is None
    with session_factory() as session:
        assert session.scalar(select(func.count(Check.id))) == 0


def test_concurrent_failures_create_only_one_active_incident(session_factory):
    monitor = create_monitor(session_factory)
    target = monitoring.MonitorTarget(
        monitor.id,
        monitor.url,
        monitor.method,
        monitor.timeout_seconds,
        monitor.interval_seconds,
        None,
    )

    def record_failure(index: int) -> None:
        monitoring._record_check(
            target,
            datetime(2026, 11, 26, 12, 0, index, tzinfo=UTC),
            None,
            None,
            "Connection failed",
        )

    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(record_failure, range(8)))

    with session_factory() as session:
        assert session.scalar(select(func.count(Check.id))) == 8
        assert session.scalar(
            select(func.count(Incident.id)).where(Incident.resolved_at.is_(None))
        ) == 1
