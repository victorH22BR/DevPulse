from unittest.mock import AsyncMock

import httpx
import pytest

from app.services.url_safety import SafeTarget, UnsafeTarget

PUBLIC_TARGET = SafeTarget(
    "https://93.184.216.34/health", "93.184.216.34", 443, "93.184.216.34", "https"
)


@pytest.fixture(autouse=True)
def safe_create(monkeypatch):
    async def resolve(_url):
        return PUBLIC_TARGET

    monkeypatch.setattr("app.api.routes.monitors.resolve_public_target", resolve)


async def create_monitor(client, **overrides):
    payload = {"name": "Public API", "url": "https://93.184.216.34/health", "method": "GET"}
    payload.update(overrides)
    return await client.post("/api/monitors", json=payload)


@pytest.mark.asyncio
async def test_health_and_monitor_crud(client):
    assert (await client.get("/api/health")).json() == {"status": "ok", "service": "DevPulse"}
    created = await create_monitor(client)
    assert created.status_code == 201
    monitor_id = created.json()["id"]
    changed = await client.patch(
        f"/api/monitors/{monitor_id}", json={"name": "Updated API", "enabled": False}
    )
    assert changed.status_code == 200
    assert changed.json()["name"] == "Updated API"
    assert changed.json()["enabled"] is False
    assert (await client.get(f"/api/monitors/{monitor_id}")).status_code == 200
    assert (await client.delete(f"/api/monitors/{monitor_id}")).status_code == 204
    assert (await client.get(f"/api/monitors/{monitor_id}")).status_code == 404


@pytest.mark.asyncio
async def test_ssrf_target_is_rejected(client, monkeypatch):
    async def reject(_url):
        raise UnsafeTarget("Private, local, reserved, and non-public addresses are not allowed")

    monkeypatch.setattr("app.api.routes.monitors.resolve_public_target", reject)
    response = await create_monitor(client, url="http://127.0.0.1/admin")
    assert response.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize("status_code", [200, 302, 404, 500])
async def test_http_responses_are_recorded_without_false_outage(client, monkeypatch, status_code):
    created = (await create_monitor(client)).json()

    async def resolve(_url):
        return PUBLIC_TARGET

    monkeypatch.setattr("app.services.monitoring.resolve_public_target", resolve)
    mocked_request = AsyncMock(return_value=(status_code, 42.5))
    monkeypatch.setattr("app.services.monitoring._request", mocked_request)
    result = await client.post(f"/api/monitors/{created['id']}/check")
    assert result.status_code == 200
    assert result.json()["status_code"] == status_code
    assert result.json()["success"] is True
    expected = "ONLINE" if status_code < 400 else "DEGRADED"
    assert (await client.get(f"/api/monitors/{created['id']}")).json()["current_status"] == expected
    assert (await client.get("/api/incidents")).json() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", [httpx.ConnectError("no route"), httpx.ReadTimeout("slow")])
async def test_connection_failures_open_one_incident_and_recovery_closes_it(
    client, monkeypatch, failure
):
    monitor = (await create_monitor(client)).json()

    async def resolve(_url):
        return PUBLIC_TARGET

    monkeypatch.setattr("app.services.monitoring.resolve_public_target", resolve)
    request = AsyncMock(side_effect=failure)
    monkeypatch.setattr("app.services.monitoring._request", request)
    await client.post(f"/api/monitors/{monitor['id']}/check")
    await client.post(f"/api/monitors/{monitor['id']}/check")
    incidents = (await client.get("/api/incidents")).json()
    assert len(incidents) == 1
    assert incidents[0]["resolved_at"] is None

    request.side_effect = None
    request.return_value = (204, 16.2)
    await client.post(f"/api/monitors/{monitor['id']}/check")
    resolved = (await client.get("/api/incidents")).json()
    assert resolved[0]["resolved_at"] is not None
    assert resolved[0]["duration_seconds"] >= 0


@pytest.mark.asyncio
async def test_dashboard_uptime_and_csv_export(client, monkeypatch):
    monitor = (await create_monitor(client)).json()

    async def resolve(_url):
        return PUBLIC_TARGET

    monkeypatch.setattr("app.services.monitoring.resolve_public_target", resolve)
    request = AsyncMock(return_value=(200, 25.0))
    monkeypatch.setattr("app.services.monitoring._request", request)
    await client.post(f"/api/monitors/{monitor['id']}/check")
    request.return_value = (503, 30.0)
    await client.post(f"/api/monitors/{monitor['id']}/check")
    dashboard = (await client.get("/api/dashboard")).json()
    assert dashboard["total_monitors"] == 1
    assert dashboard["average_uptime"] == 100.0
    assert dashboard["monitors"][0]["current_status"] == "DEGRADED"
    csv_response = await client.get("/api/exports/csv", params={"monitor_id": monitor["id"]})
    assert csv_response.status_code == 200
    assert csv_response.headers["content-type"].startswith("text/csv")
    assert "503" in csv_response.text
    assert "monitor_id" in csv_response.text
