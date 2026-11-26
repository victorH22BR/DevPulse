import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import dashboard, health, history, incidents, monitors
from app.core.config import get_settings
from app.database.connection import engine
from app.services.monitoring import scheduler_loop


def run_migrations() -> None:
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    command.upgrade(config, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if engine.url.database and engine.url.database != ":memory:":
        Path(engine.url.database).parent.mkdir(parents=True, exist_ok=True)
    run_migrations()
    stop = asyncio.Event()
    app.state.scheduler_task = asyncio.create_task(scheduler_loop(stop))
    app.state.scheduler_stop = stop
    yield
    stop.set()
    try:
        await asyncio.wait_for(app.state.scheduler_task, timeout=5)
    except TimeoutError:
        app.state.scheduler_task.cancel()
        with suppress(asyncio.CancelledError):
            await app.state.scheduler_task
    engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "Local-first HTTP API monitoring. Any received HTTP response is recorded; "
            "2xx/3xx is ONLINE, 4xx/5xx is DEGRADED, and transport or timeout failures are OFFLINE."
        ),
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.frontend_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )
    application.include_router(health.router)
    application.include_router(monitors.router)
    application.include_router(dashboard.router)
    application.include_router(incidents.router)
    application.include_router(history.router)
    return application


app = create_app()
