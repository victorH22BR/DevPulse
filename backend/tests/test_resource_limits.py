from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.database.connection import SessionLocal
from app.models import Check
from app.services.monitoring import _prune_old_checks


async def create_monitor(client, *, name="Resource-limit API"):
    return await client.post(
        "/api/monitors",
        json={"name": name, "url": "https://93.184.216.34/health", "method": "GET"},
    )


async def test_monitor_creation_respects_configured_cap(client, monkeypatch):
    monkeypatch.setattr(
        "app.api.routes.monitors.get_settings",
        lambda: SimpleNamespace(max_monitors=1),
    )

    first = await create_monitor(client)
    second = await create_monitor(client, name="Second API")

    assert first.status_code == 201
    assert second.status_code == 409


async def test_old_check_history_is_pruned_by_retention_policy(client, monkeypatch):
    monitor_response = await create_monitor(client)
    monitor_id = monitor_response.json()["id"]
    now = datetime.now(UTC)
    old = Check(
        monitor_id=monitor_id,
        success=True,
        checked_at=now - timedelta(days=91),
    )
    recent = Check(
        monitor_id=monitor_id,
        success=True,
        checked_at=now - timedelta(days=89),
    )
    with SessionLocal() as session:
        session.add_all([old, recent])
        session.commit()

    monkeypatch.setattr(
        "app.services.monitoring.get_settings",
        lambda: SimpleNamespace(check_retention_days=90),
    )

    assert _prune_old_checks() == 1
    with SessionLocal() as session:
        remaining = session.query(Check).all()
    assert len(remaining) == 1
    assert remaining[0].checked_at.replace(tzinfo=UTC).date() == (now - timedelta(days=89)).date()
