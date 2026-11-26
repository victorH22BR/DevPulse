from datetime import datetime

from pydantic import BaseModel, ConfigDict


class CheckRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    monitor_id: int
    status_code: int | None
    latency_ms: float | None
    success: bool
    error_message: str | None
    checked_at: datetime
