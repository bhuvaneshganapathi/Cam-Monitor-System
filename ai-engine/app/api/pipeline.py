from pathlib import Path
import threading
import time
import uuid
from typing import Optional

import cv2
import numpy as np

from app.activity.classifier import ActivityClassifier
from app.camera.base import CameraSource
from app.camera.factory import create_camera_source
from app.config.settings import Settings
from app.detection.detector import TrackedPerson, YoloPersonTracker, draw_overlays
from app.events.publisher import BackendEventPublisher
from app.identity.store import IdentityAssociationStore
from app.motion.features import MotionFeatureExtractor

DEMO_UPLOADS_DIR = Path(__file__).resolve().parents[2] / "demo_uploads"
DEMO_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


class VisionPipeline:
    """Coordinates capture -> detection/tracking -> motion/activity -> backend events."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.camera: Optional[CameraSource] = None
        self.tracker = YoloPersonTracker()
        self.motion = MotionFeatureExtractor()
        self.classifier = ActivityClassifier(
            sampling_window_seconds=settings.activity_window_seconds,
            stationary_candidate_seconds=settings.stationary_candidate_seconds,
            warning_period_seconds=settings.warning_period_seconds,
            inactivity_validation_seconds=settings.inactivity_validation_seconds,
            resume_validation_seconds=settings.resume_validation_seconds,
        )
        self.identity_store = IdentityAssociationStore(expiry_seconds=2.0)
        self.publisher = BackendEventPublisher(
            backend_url=settings.backend_url,
            service_id=settings.ai_service_id,
            service_token=settings.ai_service_token,
        )

        self.camera_id: str = settings.camera_id
        self.camera_index: int = settings.camera_index
        self.source_type: str = settings.camera_source
        self.video_filename: Optional[str] = None
        self.zone_task_type: Optional[str] = None
        self.tracking_session_id: str = str(uuid.uuid4())

        self._lock = threading.Lock()
        self._running = False
        self._stop_event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None

        self._latest_jpeg: Optional[bytes] = None
        self._latest_tracks: list[dict] = []
        self._latest_activity: dict[str, dict] = {}
        self._last_inference_ms: float = 0.0
        self._measured_fps: float = 0.0
        self._last_camera_online: Optional[bool] = None

    def start(
        self,
        camera_index: Optional[int] = None,
        camera_id: Optional[str] = None,
        zone_task_type: Optional[str] = None,
        source_type: Optional[str] = None,
        video_filename: Optional[str] = None,
        loop_video: bool = True,
        stationary_candidate_seconds: Optional[int] = None,
        inactivity_validation_seconds: Optional[int] = None,
    ) -> dict:
        with self._lock:
            if camera_index is not None:
                self.camera_index = camera_index
            if camera_id is not None:
                self.camera_id = camera_id
            if zone_task_type is not None:
                self.zone_task_type = zone_task_type
            if source_type is not None:
                self.source_type = source_type
            if video_filename is not None:
                self.video_filename = Path(video_filename).name
            if stationary_candidate_seconds is not None and stationary_candidate_seconds >= 1:
                self.classifier.stationary_candidate_seconds = stationary_candidate_seconds
            if inactivity_validation_seconds is not None and inactivity_validation_seconds >= 1:
                self.classifier.inactivity_validation_seconds = inactivity_validation_seconds

            if self._running:
                return self.status()

            resolved_video_path = ""
            if self.source_type == "video":
                if not self.video_filename:
                    raise ValueError("videoFilename is required when sourceType is 'video'")
                candidate = (DEMO_UPLOADS_DIR / Path(self.video_filename).name).resolve()
                if DEMO_UPLOADS_DIR.resolve() not in candidate.parents or not candidate.is_file():
                    raise FileNotFoundError(f"Demo video not found: {self.video_filename}")
                resolved_video_path = str(candidate)

            self.tracking_session_id = str(uuid.uuid4())
            self.identity_store.clear()
            self.tracker.reset_tracker()
            self.camera = create_camera_source(
                source_type=self.source_type,
                camera_index=self.camera_index,
                video_path=resolved_video_path,
                loop_video=loop_video,
                width=self.settings.frame_width,
                height=self.settings.frame_height,
            )
            connected = self.camera.connect()
            self._stop_event.clear()
            self._running = True
            self._worker_thread = threading.Thread(target=self._run_loop, daemon=True)
            self._worker_thread.start()

            if self.camera_id:
                self.publisher.publish_camera_heartbeat(
                    camera_id=self.camera_id,
                    status="ONLINE" if connected else "OFFLINE",
                    tracking_session_id=self.tracking_session_id,
                    model_version=self.tracker.model_version,
                    reason=None if connected else "Initial camera source connection unavailable",
                )
            return self.status()

    def _pause_active_verified_tracks(self, reason: str) -> None:
        if not self.camera_id:
            return
        for entry in self.identity_store.snapshot().values():
            if entry.get("identityStatus") == "VERIFIED" and entry.get("workerId"):
                self.publisher.publish_activity_event(
                    camera_id=self.camera_id,
                    tracking_session_id=self.tracking_session_id,
                    track_id=entry["trackId"],
                    worker_id=entry["workerId"],
                    identity_status="VERIFIED",
                    activity="POSSIBLE_INACTIVITY",
                    confidence=0.95,
                    model_version=self.tracker.model_version,
                    evidence={
                        "reason": reason,
                        "sustainedValidated": True,
                    },
                )

    def stop(self) -> dict:
        self._stop_event.set()
        if self._worker_thread and self._worker_thread.is_alive():
            self._worker_thread.join(timeout=2.0)
        with self._lock:
            self._pause_active_verified_tracks("camera_monitoring_stopped")
            self.identity_store.clear()
            if self.camera is not None:
                self.camera.close()
                self.camera = None
            self._running = False
            self._latest_tracks = []
            self._latest_activity = {}
            self._latest_jpeg = None
            if self.camera_id:
                self.publisher.publish_camera_heartbeat(
                    camera_id=self.camera_id,
                    status="OFFLINE",
                    tracking_session_id=self.tracking_session_id,
                    model_version=self.tracker.model_version,
                    reason="Camera stream stopped by operator",
                )
            return self.status()

    def _run_loop(self) -> None:
        target_interval = 1.0 / max(0.5, self.settings.inference_fps)
        last_heartbeat = 0.0

        while not self._stop_event.is_set():
            loop_start = time.monotonic()
            cam = self.camera
            if cam is None:
                time.sleep(0.2)
                continue

            cam_health = cam.health()
            if self._last_camera_online is not None and cam_health.online != self._last_camera_online:
                if self.camera_id:
                    self.publisher.publish_camera_heartbeat(
                        camera_id=self.camera_id,
                        status="ONLINE" if cam_health.online else "OFFLINE",
                        tracking_session_id=self.tracking_session_id,
                        model_version=self.tracker.model_version,
                        reason=cam_health.last_error,
                    )
            self._last_camera_online = cam_health.online

            if self.camera_id and (loop_start - last_heartbeat) >= 15.0 and cam_health.online:
                self.publisher.publish_camera_heartbeat(
                    camera_id=self.camera_id,
                    status="ONLINE",
                    tracking_session_id=self.tracking_session_id,
                    model_version=self.tracker.model_version,
                )
                last_heartbeat = loop_start

            frame_obj = cam.read_frame()
            if frame_obj is None:
                if cam_health.source_type == "DEMO_VIDEO" and not cam_health.online:
                    self._pause_active_verified_tracks("demo_video_finished")
                    self.identity_store.clear()
                time.sleep(0.05)
                continue

            t0 = time.monotonic()
            tracks: list[TrackedPerson] = self.tracker.detect_and_track(frame_obj.image)
            now = time.monotonic()
            active_ids = {t.track_id for t in tracks}

            expired = self.identity_store.expire_missing(active_ids, now)
            for item in expired:
                if item.worker_id is not None and self.camera_id:
                    # Verified worker left the camera frame while monitoring online -> pause work timer
                    self.publisher.publish_activity_event(
                        camera_id=self.camera_id,
                        tracking_session_id=self.tracking_session_id,
                        track_id=item.track_id,
                        worker_id=item.worker_id,
                        identity_status="VERIFIED",
                        activity="POSSIBLE_INACTIVITY",
                        confidence=0.95,
                        model_version=self.tracker.model_version,
                        evidence={
                            "reason": "worker_left_camera_frame",
                            "sustainedValidated": True,
                        },
                    )
                else:
                    self.publisher.publish_activity_event(
                        camera_id=self.camera_id,
                        tracking_session_id=self.tracking_session_id,
                        track_id=item.track_id,
                        worker_id=None,
                        identity_status="AMBIGUOUS",
                        activity="UNKNOWN",
                        confidence=0.0,
                        model_version=self.tracker.model_version,
                        evidence={"reason": "track_lost_expired"},
                    )

            activity_snapshot: dict[str, dict] = {}
            tracks_payload: list[dict] = []

            for det in tracks:
                ident = self.identity_store.mark_seen(det.track_id, now)
                motion_sample = self.motion.compute(det.track_id, frame_obj.image, det.bbox, now)
                decision = self.classifier.evaluate(
                    track_id=det.track_id,
                    detection_confidence=det.confidence,
                    sample=motion_sample,
                    zone_task_type=self.zone_task_type,
                )

                activity_snapshot[det.track_id] = {
                    "activity": decision.activity,
                    "confidence": decision.confidence,
                    "evidence": decision.evidence,
                }
                tracks_payload.append(
                    {
                        "trackId": det.track_id,
                        "bbox": list(det.bbox),
                        "confidence": det.confidence,
                        "identityStatus": ident.identity_status,
                        "workerId": ident.worker_id,
                        "workerLabel": ident.worker_label,
                        "activity": decision.activity,
                    }
                )

                if decision.should_emit and self.camera_id:
                    self.publisher.publish_activity_event(
                        camera_id=self.camera_id,
                        tracking_session_id=self.tracking_session_id,
                        track_id=det.track_id,
                        worker_id=ident.worker_id,
                        identity_status=ident.identity_status,
                        activity=decision.activity,
                        confidence=decision.confidence,
                        model_version=self.tracker.model_version,
                        evidence=decision.evidence,
                    )

            self.motion.prune(active_ids)
            self.classifier.prune(active_ids)

            annotated = draw_overlays(
                frame_obj.image,
                tracks,
                self.identity_store.snapshot(),
                activity_snapshot,
            )
            ok, encoded = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 85])

            inference_ms = round((time.monotonic() - t0) * 1000.0, 1)
            elapsed = time.monotonic() - loop_start
            fps = round(1.0 / max(0.001, elapsed), 2)

            with self._lock:
                self._last_inference_ms = inference_ms
                self._measured_fps = fps
                self._latest_tracks = tracks_payload
                self._latest_activity = activity_snapshot
                if ok:
                    self._latest_jpeg = encoded.tobytes()

            sleep_for = target_interval - (time.monotonic() - loop_start)
            if sleep_for > 0:
                time.sleep(sleep_for)

    def verify_track_local(self, track_id: str, worker_id: str, worker_label: str) -> dict:
        entry = self.identity_store.verify(track_id, worker_id, worker_label, time.monotonic())
        # Force an immediate activity event emission for the newly verified worker on next frame
        self.classifier._last_emitted_state.pop(track_id, None)
        self.classifier._last_emitted_ts.pop(track_id, None)
        return {
            "trackId": entry.track_id,
            "workerId": entry.worker_id,
            "workerLabel": entry.worker_label,
            "identityStatus": entry.identity_status,
        }

    def latest_jpeg_or_placeholder(self) -> bytes:
        with self._lock:
            if self._latest_jpeg is not None:
                return self._latest_jpeg

        canvas = np.zeros((self.settings.frame_height, self.settings.frame_width, 3), dtype=np.uint8)
        canvas[:] = (15, 23, 42)
        cv2.putText(
            canvas,
            "Camera Offline / Idle - Start stream to view live detections",
            (28, self.settings.frame_height // 2),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (203, 213, 225),
            1,
            cv2.LINE_AA,
        )
        _, encoded = cv2.imencode(".jpg", canvas)
        return encoded.tobytes()

    def status(self) -> dict:
        cam_health = self.camera.health().to_dict() if self.camera is not None else None
        return {
            "running": self._running,
            "sourceType": self.source_type,
            "videoFilename": self.video_filename,
            "cameraId": self.camera_id,
            "cameraIndex": self.camera_index,
            "trackingSessionId": self.tracking_session_id,
            "modelVersion": self.tracker.model_version,
            "modelLoadError": self.tracker.load_error,
            "inferenceMs": self._last_inference_ms,
            "measuredFps": self._measured_fps,
            "bufferedEvents": self.publisher.buffered_count,
            "sentEvents": self.publisher.sent_count,
            "camera": cam_health,
            "tracks": self._latest_tracks,
        }
