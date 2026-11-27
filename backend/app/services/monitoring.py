import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from threading import Lock

import anyio
import httpx
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.database.connection import SessionLocal
from app.models import Check, Incident, Monitor
from app.services.url_safety import SafeTarget, resolve_public_target

logger = logging.getLogger(__name__)
_record_lock = Lock()


@dataclass(frozen=True)
class MonitorTarget:
    id: int
    url: str
    method: str
    timeout_seconds: float
    interval_seconds: int
    last_checked_at: datetime | None
    scheduled: bool = False


class PinnedIPTransport(httpx.AsyncHTTPTransport):
    def __init__(self, target: SafeTarget) -> None:
        self.target = target
        super().__init__(verify=True, retries=0)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        request.extensions["sni_hostname"] = self.target.hostname
        request.extensions["server_hostname"] = self.target.hostname
        request.url = request.url.copy_with(host=self.target.ip_address, port=self.target.port)
        request.headers["Host"] = self.target.hostname
        return await super().handle_async_request(request)


async def _request(target: SafeTarget, method: str, timeout: float) -> tuple[int, float]:
    started = time.perf_counter()
    async with httpx.AsyncClient(
        transport=PinnedIPTransport(target),
        follow_redirects=False,
        trust_env=False,
        timeout=httpx.Timeout(timeout),
        headers={"User-Agent": "DevPulse/0.1", "Accept-Encoding": "identity"},
    ) as client:
        async with client.stream(method, target.url) as response:
            size = 0
            async for chunk in response.aiter_raw():
                size += len(chunk)
                if size >= get_settings().max_response_bytes:
                    break
            return response.status_code, round((time.perf_counter() - started) * 1000, 2)


def _snapshot(monitor: Monitor, *, scheduled: bool = False) -> MonitorTarget:
    return MonitorTarget(
        monitor.id,
        monitor.url,
        monitor.method,
        monitor.timeout_seconds,
        monitor.interval_seconds,
        monitor.last_checked_at,
        scheduled,
    )


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _matches_target(monitor: Monitor, target: MonitorTarget) -> bool:
    return (
        monitor.url == target.url
        and monitor.method == target.method
        and monitor.timeout_seconds == target.timeout_seconds
        and monitor.interval_seconds == target.interval_seconds
    )


def _scheduled_target_is_current(target: MonitorTarget) -> bool:
    with SessionLocal() as session:
        monitor = session.get(Monitor, target.id)
        return bool(
            monitor
            and monitor.enabled
            and _matches_target(monitor, target)
            and _utc(monitor.last_checked_at) == _utc(target.last_checked_at)
        )


def _record_check(
    target: MonitorTarget,
    checked_at: datetime,
    status_code: int | None,
    latency_ms: float | None,
    error: str | None,
) -> Check | None:
    with _record_lock, SessionLocal() as session:
        monitor = session.get(Monitor, target.id)
        if monitor is None or not _matches_target(monitor, target):
            return None
        if target.scheduled and (
            not monitor.enabled
            or _utc(monitor.last_checked_at) != _utc(target.last_checked_at)
        ):
            return None
        success = status_code is not None
        monitor.last_checked_at = checked_at
        monitor.last_latency_ms = latency_ms
        monitor.current_status = (
            "OFFLINE" if not success else "ONLINE" if status_code < 400 else "DEGRADED"
        )
        check = Check(
            monitor_id=monitor.id,
            status_code=status_code,
            latency_ms=latency_ms,
            success=success,
            error_message=error,
            checked_at=checked_at,
        )
        session.add(check)
        active = session.scalar(
            select(Incident)
            .where(Incident.monitor_id == monitor.id, Incident.resolved_at.is_(None))
            .order_by(Incident.started_at.desc())
        )
        if not success and active is None:
            session.add(
                Incident(
                    monitor_id=monitor.id,
                    started_at=checked_at,
                    message=error or "The endpoint did not return an HTTP response",
                )
            )
        elif success and active is not None:
            active.resolved_at = checked_at
        session.commit()
        session.refresh(check)
        return check


async def run_check(monitor: MonitorTarget | Monitor) -> Check | None:
    target = monitor if isinstance(monitor, MonitorTarget) else _snapshot(monitor)
    checked_at = datetime.now(UTC)
    status_code: int | None = None
    latency_ms: float | None = None
    error: str | None = None
    try:
        if target.scheduled and not await anyio.to_thread.run_sync(
            _scheduled_target_is_current, target
        ):
            return None
        safe_target = await resolve_public_target(target.url)
        status_code, latency_ms = await _request(safe_target, target.method, target.timeout_seconds)
    except (httpx.TimeoutException, TimeoutError):
        error = "Request timed out"
    except (httpx.HTTPError, OSError, ValueError) as exc:
        error = "Connection failed: " + type(exc).__name__
    except Exception as exc:
        logger.warning("Monitor check failed (%s)", type(exc).__name__)
        error = "Check failed"
    return await anyio.to_thread.run_sync(
        _record_check, target, checked_at, status_code, latency_ms, error
    )


def _due_targets() -> list[MonitorTarget]:
    now = datetime.now(UTC)
    with SessionLocal() as session:
        monitors = session.scalars(select(Monitor).where(Monitor.enabled.is_(True))).all()
        return [
            _snapshot(monitor, scheduled=True)
            for monitor in monitors
            if monitor.last_checked_at is None
            or (now - monitor.last_checked_at.replace(tzinfo=UTC)).total_seconds()
            >= monitor.interval_seconds
        ]


def _prune_old_checks() -> int:
    cutoff = datetime.now(UTC) - timedelta(days=get_settings().check_retention_days)
    with SessionLocal() as session:
        result = session.execute(delete(Check).where(Check.checked_at < cutoff))
        session.commit()
        return result.rowcount or 0


async def scheduler_loop(stop: asyncio.Event) -> None:
    last_cleanup = 0.0
    while not stop.is_set():
        try:
            if time.monotonic() - last_cleanup >= 86400:
                removed = await anyio.to_thread.run_sync(_prune_old_checks)
                if removed:
                    logger.info("Pruned %d check records past retention", removed)
                last_cleanup = time.monotonic()
            targets = await anyio.to_thread.run_sync(_due_targets)
            semaphore = asyncio.Semaphore(10)

            async def check(target: MonitorTarget, limit: asyncio.Semaphore = semaphore) -> None:
                async with limit:
                    await run_check(target)

            await asyncio.gather(*(check(target) for target in targets), return_exceptions=True)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Scheduler cycle failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=get_settings().scheduler_poll_seconds)
        except TimeoutError:
            pass
