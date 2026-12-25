from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "staging", "production"] = Field(
        default="development", alias="APP_ENV"
    )
    log_level: str = Field(default="info", alias="LOG_LEVEL")

    ai_host: str = Field(default="127.0.0.1", alias="AI_HOST")
    ai_port: int = Field(default=8000, alias="AI_PORT")
    backend_url: str = Field(default="http://127.0.0.1:4000", alias="BACKEND_URL")

    ai_service_id: str = Field(default="ai-edge-local-01", alias="AI_SERVICE_ID")
    ai_service_token: str = Field(default="", alias="AI_SERVICE_TOKEN")

    camera_source: Literal["webcam", "rtsp"] = Field(default="webcam", alias="CAMERA_SOURCE")
    camera_index: int = Field(default=0, alias="CAMERA_INDEX")
    camera_id: str = Field(default="", alias="CAMERA_ID")

    inference_fps: float = Field(default=5.0, ge=0.5, le=30.0, alias="INFERENCE_FPS")
    frame_width: int = Field(default=1280, ge=160, le=1920, alias="FRAME_WIDTH")
    frame_height: int = Field(default=720, ge=120, le=1080, alias="FRAME_HEIGHT")
    raw_video_storage: bool = Field(default=False, alias="RAW_VIDEO_STORAGE")

    activity_window_seconds: int = Field(default=3, ge=1, alias="ACTIVITY_WINDOW_SECONDS")
    stationary_candidate_seconds: int = Field(default=10, ge=3, alias="STATIONARY_CANDIDATE_SECONDS")
    warning_period_seconds: int = Field(default=5, ge=1, alias="WARNING_PERIOD_SECONDS")
    inactivity_validation_seconds: int = Field(default=15, ge=5, alias="INACTIVITY_VALIDATION_SECONDS")
    resume_validation_seconds: int = Field(default=3, ge=1, alias="RESUME_VALIDATION_SECONDS")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
