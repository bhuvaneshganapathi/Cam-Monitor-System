from collections import deque
from datetime import datetime, timezone
from pathlib import Path
import threading
import time
from typing import Optional

import cv2

from app.camera.base import CameraHealth, CameraSource, CapturedFrame


class VideoFileSource(CameraSource):
    """Demo video file adapter pacing frames at real-time FPS into a bounded queue."""

    def __init__(
        self,
        video_path: str,
        width: int = 640,
        height: int = 360,
        loop: bool = True,
    ) -> None:
        self.video_path = str(Path(video_path).resolve())
        self.filename = Path(video_path).name
        self.target_width = width
        self.target_height = height
        self.loop = loop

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
        self._source_fps = 15.0

    def connect(self) -> bool:
        path = Path(self.video_path)
        if not path.is_file():
            self._online = False
            self._last_error = f"Demo video not found: {self.filename}"
            return False

        with self._lock:
            if self._thread and self._thread.is_alive():
                return self._online
            self._stop_event.clear()
            cap = cv2.VideoCapture(self.video_path)
            if not cap.isOpened():
                cap.release()
                self._online = False
                self._last_error = f"Unable to open video file: {self.filename}"
                return False

            fps = float(cap.get(cv2.CAP_PROP_FPS) or 15.0)
            self._source_fps = min(30.0, max(5.0, fps))
            self._actual_width = self.target_width
            self._actual_height = self.target_height
            self._cap = cap
            self._online = True
            self._last_error = None
            self._thread = threading.Thread(target=self._capture_loop, daemon=True)
            self._thread.start()
            return True

    def _capture_loop(self) -> None:
        frame_interval = 1.0 / self._source_fps
        while not self._stop_event.is_set():
            tick_start = time.monotonic()
            cap = self._cap
            if cap is None or not cap.isOpened():
                self._online = False
                self._last_error = "Video stream closed"
                break

            ok, frame = cap.read()
            if not ok or frame is None:
                if self.loop:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    self._reconnect_count += 1
                    continue
                self._online = False
                self._last_error = "End of demo video reached"
                break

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
                self._last_error = None

            elapsed = time.monotonic() - tick_start
            sleep_for = frame_interval - elapsed
            if sleep_for > 0:
                time.sleep(sleep_for)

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
                source_type="DEMO_VIDEO",
                device_label=f"video:{self.filename}",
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
