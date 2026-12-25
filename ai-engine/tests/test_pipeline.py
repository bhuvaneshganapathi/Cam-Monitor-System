from pathlib import Path
import time

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.activity.classifier import ActivityClassifier
from app.camera.rtsp import redact_rtsp_url
from app.camera.video_file import VideoFileSource
from app.events.publisher import BackendEventPublisher
from app.identity.store import IdentityAssociationStore
from app.main import app
from app.motion.features import MotionFeatureExtractor, MotionSample


def test_rtsp_credential_redaction():
    raw = "rtsp://admin:SuperSecret123@192.168.10.25:554/stream1"
    redacted = redact_rtsp_url(raw)
    assert "SuperSecret123" not in redacted
    assert "admin" not in redacted
    assert "[REDACTED]:[REDACTED]" in redacted


def test_motion_extractor_detects_roi_micro_motion():
    extractor = MotionFeatureExtractor()
    frame1 = np.zeros((360, 640, 3), dtype=np.uint8)
    frame2 = np.zeros((360, 640, 3), dtype=np.uint8)
    frame2[120:180, 220:280] = 200

    s1 = extractor.compute("track-1", frame1, (200, 100, 300, 300), 1.0)
    s2 = extractor.compute("track-1", frame2, (200, 100, 300, 300), 1.2)
    assert s1.displacement_ratio == 0.0
    assert s2.displacement_ratio == 0.0
    assert s2.roi_motion_score > 0.015


def test_activity_classifier_respects_stationary_work_and_unknown_safeguards():
    clf = ActivityClassifier(
        sampling_window_seconds=3,
        stationary_candidate_seconds=10,
        warning_period_seconds=5,
        inactivity_validation_seconds=15,
    )

    d_unknown = clf.evaluate(
        "track-1",
        0.30,
        MotionSample(displacement_ratio=0.0, roi_motion_score=0.0, observed_at=1.0),
    )
    assert d_unknown.activity == "UNKNOWN"

    d_zone = clf.evaluate(
        "track-2",
        0.85,
        MotionSample(displacement_ratio=0.0, roi_motion_score=0.0, observed_at=35.0),
        zone_task_type="QUALITY_INSPECTION",
    )
    assert d_zone.activity == "STATIONARY_WORK"

    d_obs = clf.evaluate(
        "track-3",
        0.88,
        MotionSample(displacement_ratio=0.0, roi_motion_score=0.001, observed_at=10.0),
    )
    assert d_obs.activity == "STATIONARY_WORK"

    d_warn = clf.evaluate(
        "track-3",
        0.88,
        MotionSample(displacement_ratio=0.0, roi_motion_score=0.001, observed_at=22.0),
    )
    assert d_warn.activity == "POSSIBLE_INACTIVITY"
    assert d_warn.evidence["sustainedValidated"] is False

    d_valid = clf.evaluate(
        "track-3",
        0.88,
        MotionSample(displacement_ratio=0.0, roi_motion_score=0.001, observed_at=36.0),
    )
    assert d_valid.activity == "POSSIBLE_INACTIVITY"
    assert d_valid.evidence["sustainedValidated"] is True


def test_identity_store_verification_and_expiry():
    store = IdentityAssociationStore(expiry_seconds=5.0)
    entry = store.verify("track-1", "worker-1", "EMP-1001 Aarav", now=10.0)
    assert entry.identity_status == "VERIFIED"

    store.verify("track-2", "worker-1", "EMP-1001 Aarav", now=12.0)
    assert "track-1" not in store.snapshot()

    expired = store.expire_missing(active_track_ids=set(), now=20.0)
    assert len(expired) == 1
    assert expired[0].identity_status == "AMBIGUOUS"


def test_publisher_buffers_on_connection_error():
    pub = BackendEventPublisher(
        backend_url="http://127.0.0.1:59999",
        service_id="ai-test",
        service_token="secret-token",
        max_buffer=3,
    )
    for i in range(5):
        ok = pub.publish_activity_event(
            camera_id="cam-1",
            tracking_session_id="sess-1",
            track_id=f"track-{i}",
            worker_id=None,
            identity_status="UNVERIFIED",
            activity="UNKNOWN",
            confidence=0.5,
            model_version="yolo11n",
            evidence={},
        )
        assert ok is False

    assert pub.buffered_count == 3


def test_video_file_source_reads_frames(tmp_path: Path):
    video_path = tmp_path / "sample.avi"
    writer = cv2.VideoWriter(
        str(video_path),
        cv2.VideoWriter_fourcc(*"MJPG"),
        10.0,
        (320, 240),
    )
    for i in range(5):
        frame = np.full((240, 320, 3), i * 30, dtype=np.uint8)
        writer.write(frame)
    writer.release()

    src = VideoFileSource(str(video_path), width=320, height=240, loop=True)
    assert src.connect() is True
    frame_obj = None
    for _ in range(20):
        frame_obj = src.read_frame()
        if frame_obj is not None:
            break
        time.sleep(0.05)
    assert frame_obj is not None
    assert frame_obj.image.shape == (240, 320, 3)
    assert src.health().source_type == "DEMO_VIDEO"
    src.close()


def test_ai_api_endpoints_status_verify_and_demo_videos():
    client = TestClient(app)
    res_status = client.get("/status")
    assert res_status.status_code == 200
    assert res_status.json()["running"] is False

    res_verify = client.post(
        "/identity/verify-local",
        json={"trackId": "track-7", "workerId": "w-1", "workerLabel": "EMP-1001"},
    )
    assert res_verify.status_code == 200
    assert res_verify.json()["identityStatus"] == "VERIFIED"

    res_videos = client.get("/camera/demo-videos")
    assert res_videos.status_code == 200
    assert "videos" in res_videos.json()

    bad_upload = client.post(
        "/camera/upload-demo-video",
        files={"file": ("malware.exe", b"not-a-video", "application/octet-stream")},
    )
    assert bad_upload.status_code == 400

    res_snap = client.get("/snapshot.jpg")
    assert res_snap.status_code == 200
    assert res_snap.headers["content-type"] == "image/jpeg"
