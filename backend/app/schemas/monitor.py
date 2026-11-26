from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class MonitorCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    url: str = Field(min_length=8, max_length=2048)
    method: Literal["GET", "POST"] = "GET"
    interval_seconds: int = Field(default=60, ge=15, le=86400)
    timeout_seconds: float = Field(default=10, gt=0, le=60)
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Name cannot be blank")
        return value


class MonitorUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    url: str | None = Field(default=None, min_length=8, max_length=2048)
    method: Literal["GET", "POST"] | None = None
    interval_seconds: int | None = Field(default=None, ge=15, le=86400)
    timeout_seconds: float | None = Field(default=None, gt=0, le=60)
    enabled: bool | None = None


class MonitorRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    url: str
    method: str
    interval_seconds: int
    timeout_seconds: float
    enabled: bool
    created_at: datetime
    last_checked_at: datetime | None
    last_latency_ms: float | None
    current_status: str
