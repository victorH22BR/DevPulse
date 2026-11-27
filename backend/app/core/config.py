from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "DevPulse"
    app_version: str = "0.1.0"
    database_url: str = "sqlite:///./data/devpulse.db"
    frontend_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    scheduler_poll_seconds: float = Field(default=2.0, ge=0.5, le=60)
    max_response_bytes: int = Field(default=65536, ge=1024, le=1048576)
    max_monitors: int = Field(default=100, ge=1, le=10000)
    check_retention_days: int = Field(default=90, ge=1, le=3650)


@lru_cache
def get_settings() -> Settings:
    return Settings()
