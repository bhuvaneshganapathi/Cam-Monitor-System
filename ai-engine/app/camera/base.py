from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

import numpy as np


@dataclass
class CameraHealth:
    online: bool
    source_type: str
    device_label: str
    frame_age_ms: Optional[float] = None
    reconnect_count: int = 0
    decode_errors: int = 0
    dropped_frames: int = 0
    last_error: Optional[str] = None
    last_frame_at: Optional[str] = None
    width: int = 0
    height: int = 0

    def to_dict(self) -> dict:
        return {
            "online": self.online,
            "sourceType": self.source_type,
            "deviceLabel": self.device_label,
            "frameAgeMs": self.frame_age_ms,
            "reconnectCount": self.reconnect_count,
            "decodeErrors": self.decode_errors,
            "droppedFrames": self.dropped_frames,
            "lastError": self.last_error,
            "lastFrameAt": self.last_frame_at,
            "width": self.width,
            "height": self.height,
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }


@dataclass
class CapturedFrame:
    image: np.ndarray
    captured_at: float
    sequence_id: int


class CameraSource(ABC):
    @abstractmethod
    def connect(self) -> bool:
        """Open camera stream or device."""

    @abstractmethod
    def read_frame(self) -> Optional[CapturedFrame]:
        """Return latest in-memory frame without unbounded backlog."""

    @abstractmethod
    def health(self) -> CameraHealth:
        """Return current camera health telemetry."""

    @abstractmethod
    def close(self) -> None:
        """Release camera resources."""
