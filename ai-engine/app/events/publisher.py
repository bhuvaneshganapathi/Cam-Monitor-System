from collections import deque
from datetime import datetime, timezone
import threading
import uuid
import requests


class BackendEventPublisher:
    """Publishes authenticated AI events and heartbeats with bounded offline buffer."""

    def __init__(
        self,
        backend_url: str,
        service_id: str,
        service_token: str,
        max_buffer: int = 200,
    ) -> None:
        self.backend_url = backend_url.rstrip("/")
        self.service_id = service_id
        self.service_token = service_token
        self._buffer: deque[dict] = deque(maxlen=max_buffer)
        self._lock = threading.Lock()
        self.sent_count = 0
        self.failed_count = 0

    def _headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "x-ai-service-id": self.service_id,
            "x-ai-service-token": self.service_token,
        }

    def publish_activity_event(
        self,
        *,
        camera_id: str,
        tracking_session_id: str,
        track_id: str,
        worker_id: str | None,
        identity_status: str,
        activity: str,
        confidence: float,
        model_version: str,
        evidence: dict,
    ) -> bool:
        if not camera_id or not self.service_token:
            return False

        payload = {
            "eventId": str(uuid.uuid4()),
            "cameraId": camera_id,
            "trackingSessionId": tracking_session_id,
            "trackId": track_id,
            "workerId": worker_id,
            "identityStatus": identity_status,
            "activity": activity,
            "confidence": confidence,
            "observedAt": datetime.now(timezone.utc).isoformat(),
            "modelVersion": model_version,
            "evidence": evidence,
        }
        return self._send_or_buffer("/api/v1/ai/events", payload)

    def publish_camera_heartbeat(
        self,
        *,
        camera_id: str,
        status: str,
        tracking_session_id: str,
        model_version: str,
        reason: str | None = None,
    ) -> bool:
        if not camera_id or not self.service_token:
            return False
        payload = {
            "status": status,
            "trackingSessionId": tracking_session_id,
            "modelVersion": model_version,
            **({"reason": reason} if reason else {}),
        }
        return self._send_or_buffer(f"/api/v1/cameras/{camera_id}/heartbeat", payload)

    def _send_or_buffer(self, path: str, payload: dict) -> bool:
        try:
            resp = requests.post(
                f"{self.backend_url}{path}",
                json=payload,
                headers=self._headers(),
                timeout=3.0,
            )
            if resp.status_code < 300:
                self.sent_count += 1
                self.flush_buffer()
                return True
            self.failed_count += 1
        except requests.RequestException:
            self.failed_count += 1
            with self._lock:
                self._buffer.append({"path": path, "payload": payload})
        return False

    def flush_buffer(self) -> int:
        flushed = 0
        with self._lock:
            while self._buffer:
                item = self._buffer[0]
                try:
                    resp = requests.post(
                        f"{self.backend_url}{item['path']}",
                        json=item["payload"],
                        headers=self._headers(),
                        timeout=3.0,
                    )
                    if resp.status_code < 300 or resp.status_code == 422:
                        self._buffer.popleft()
                        flushed += 1
                    else:
                        break
                except requests.RequestException:
                    break
        return flushed

    @property
    def buffered_count(self) -> int:
        with self._lock:
            return len(self._buffer)
