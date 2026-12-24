import re
import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Optional

import cv2

from app.camera.base import CameraHealth, CameraSource, CapturedFrame


def redact_rtsp_url(url: str) -> str:
    """Never leak RTSP credentials in logs or health responses."""
    return re.sub(r"://([^:@/]+):([^@/]+)@", "://[REDACTED]:[REDACTED]@", url)


class RTSPSource(CameraSource):
    """Enterprise CCTV RTSP adapter with reconnect, timeout, and redacted diagnostics."""

    def __init__(self, rtsp_url: str, width: int = 640, height: int = 360) -> None:
        self._rtsp_url = rtsp_url
        self.redacted_label = redact_rtsp_url(rtsp_url)
        self.target_width = width
        self.target_height = height
        self._cap: Optional[cv2.VideoCapture] = None
        self._buffer: deque[CapturedFrame] = deque(maxlen=1)
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None

        self._online = False
        self._reconnect_count = 0
        self._decode_errors = 0
        self._dropped_frames = 0
        self._last_error: Optional[str] = None
        self._last_frame_ts: Optional[float] = None
        self._sequence_id = 0
        self._actual_width = width
        self._actual_height = height

    def connect(self) -> bool:
        if not self._rtsp_url:
            self._last_error = "RTSP URL is not configured"
            return False
        with self._lock:
            self._stop_event.clear()
            cap = cv2.VideoCapture(self._rtsp_url, cv2.CAP_FFMPEG)
            if not cap.isOpened():
                cap.release()
                self._online = False
                self._last_error = f"Unable to connect RTSP stream {self.redacted_label}"
                return False
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            self._cap = cap
            self._online = True
            self._last_error = None
            self._thread = threading.Thread(target=self._capture_loop, daemon=True)
            self._thread.start()
            return True

    def _capture_loop(self) -> None:
        while not self._stop_event.is_set():
            cap = self._cap
            if cap is None or not cap.isOpened():
                self._online = False
                self._reconnect_count += 1
                time.sleep(2.0)
                cap = cv2.VideoCapture(self._rtsp_url, cv2.CAP_FFMPEG)
                if not cap.isOpened():
                    cap.release()
                    self._last_error = f"RTSP reconnect failed for {self.redacted_label}"
                    continue
                self._cap = cap
                self._online = True
                self._last_error = None

            ok, frame = cap.read()
            if not ok or frame is None:
                self._decode_errors += 1
                self._online = False
                self._last_error = "RTSP frame decode failed"
                cap.release()
                self._cap = None
                time.sleep(1.0)
                continue

            resized = cv2.resize(frame, (self.target_width, self.target_height))
            now = time.monotonic()
            with self._lock:
                if len(self._buffer) == 1:
                    self._dropped_frames += 1
                self._sequence_id += 1
                self._buffer.append(
                    CapturedFrame(image=resized, captured_at=now, sequence_id=self._sequence_id)
                )
                self._last_frame_ts = now
                self._online = True

            time.sleep(0.01)

    def read_frame(self) -> Optional[CapturedFrame]:
        with self._lock:
            if not self._buffer:
                return None
            return self._buffer.pop()

    def health(self) -> CameraHealth:
        with self._lock:
            age_ms = (
                round((time.monotonic() - self._last_frame_ts) * 1000.0, 1)
                if self._last_frame_ts is not None
                else None
            )
            return CameraHealth(
                online=self._online,
                source_type="RTSP",
                device_label=self.redacted_label,
                frame_age_ms=age_ms,
                reconnect_count=self._reconnect_count,
                decode_errors=self._decode_errors,
                dropped_frames=self._dropped_frames,
                last_error=self._last_error,
                last_frame_at=datetime.now(timezone.utc).isoformat()
                if self._last_frame_ts is not None
                else None,
                width=self._actual_width,
                height=self._actual_height,
            )

    def close(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        with self._lock:
            if self._cap is not None:
                self._cap.release()
                self._cap = None
            self._buffer.clear()
            self._online = False
