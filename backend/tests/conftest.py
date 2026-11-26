import os
import sys
import tempfile
from pathlib import Path

database_file = Path(tempfile.gettempdir()) / f"devpulse-tests-{os.getpid()}.db"
os.environ.setdefault("DATABASE_URL", f"sqlite:///{database_file}")
os.environ.setdefault("SCHEDULER_POLL_SECONDS", "60")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest_asyncio  # noqa: E402
from asgi_lifespan import LifespanManager  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest_asyncio.fixture
async def client(monkeypatch):
    from app.services.url_safety import SafeTarget

    async def safe_resolver(url):
        from urllib.parse import urlsplit

        host = urlsplit(url).hostname or "example.com"
        return SafeTarget(url, host, 443, "93.184.216.34", "https")

    monkeypatch.setattr("app.api.routes.monitors.resolve_public_target", safe_resolver)

    async def idle_scheduler(stop):
        await stop.wait()

    monkeypatch.setattr("app.main.scheduler_loop", idle_scheduler)
    from app.database.base import Base
    from app.database.connection import engine
    from app.models import Check, Incident, Monitor  # noqa: F401

    with engine.begin() as connection:
        Base.metadata.drop_all(connection)
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version")
    async with LifespanManager(app) as manager:
        async with AsyncClient(
            transport=ASGITransport(app=manager.app), base_url="http://test"
        ) as test_client:
            yield test_client
