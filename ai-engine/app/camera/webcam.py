import os
import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Optional

import cv2

from app.camera.base import CameraHealth, CameraSource, CapturedFrame


class WebcamSource(CameraSource):
    """Windows laptop / USB webcam adapter with bounded latest-frame queue."""

    def __init__(self, device_index: int = 0, width: int = 640, height: int = 360) -> None:
        self.device_index = device_index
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
        self._actual_width = 0
        self._actual_height = 0

    def _open_capture(self) -> Optional[cv2.VideoCapture]:
        backend = cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY
        cap = cv2.VideoCapture(self.device_index, backend)
        if not cap.isOpened() and os.name == "nt":
            cap.release()
            cap = cv2.VideoCapture(self.device_index)
        if not cap.isOpened():
            cap.release()
            return None

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.target_width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.target_height)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        self._actual_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or self.target_width)
        self._actual_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or self.target_height)
        return cap

    def connect(self) -> bool:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return self._online
            self._stop_event.clear()
            cap = self._open_capture()
            if cap is None:
                self._online = False
                self._last_error = f"Unable to open webcam index {self.device_index}"
                return False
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
                time.sleep(1.0)
                cap = self._open_capture()
                if cap is None:
                    self._last_error = f"Webcam index {self.device_index} disconnected"
                    continue
                self._cap = cap
                self._online = True
                self._last_error = None

            ok, frame = cap.read()
            if not ok or frame is None:
                self._decode_errors += 1
                self._online = False
                self._last_error = "Failed to read frame from webcam"
                cap.release()
                self._cap = None
                time.sleep(0.5)
                continue

            now = time.monotonic()
            with self._lock:
                if len(self._buffer) == 1:
                    self._dropped_frames += 1
                self._sequence_id += 1
                self._buffer.append(
                    CapturedFrame(image=frame, captured_at=now, sequence_id=self._sequence_id)
                )
                self._last_frame_ts = now
                self._online = True
                self._last_error = None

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
            last_iso = (
                datetime.now(timezone.utc).isoformat() if self._last_frame_ts is not None else None
            )
            return CameraHealth(
                online=self._online,
                source_type="WEBCAM",
                device_label=f"webcam:{self.device_index}",
                frame_age_ms=age_ms,
                reconnect_count=self._reconnect_count,
                decode_errors=self._decode_errors,
                dropped_frames=self._dropped_frames,
                last_error=self._last_error,
                last_frame_at=last_iso,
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
