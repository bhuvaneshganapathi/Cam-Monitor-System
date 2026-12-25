from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
import re
import time
from typing import Optional
import uuid

import cv2
from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api.pipeline import DEMO_UPLOADS_DIR, VisionPipeline
from app.camera.factory import probe_local_webcams
from app.config.logging import configure_logging
from app.config.settings import get_settings

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
MAX_DEMO_VIDEO_BYTES = 150 * 1024 * 1024  # 150 MB


class StartCameraRequest(BaseModel):
    cameraIndex: Optional[int] = None
    cameraId: Optional[str] = None
    zoneTaskType: Optional[str] = None
    sourceType: Optional[str] = None
    videoFilename: Optional[str] = None
    loopVideo: bool = True
    stationaryCandidateSeconds: Optional[int] = None
    inactivityValidationSeconds: Optional[int] = None


class VerifyLocalTrackRequest(BaseModel):
    trackId: str
    workerId: str
    workerLabel: str


def _safe_video_filename(original_name: str) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]", "_", Path(original_name).stem)[:48] or "demo"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported video format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_VIDEO_EXTENSIONS))}",
        )
    return f"{stem}-{uuid.uuid4().hex[:8]}{ext}"


def _probe_video_metadata(path: Path) -> dict:
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        cap.release()
        return {"valid": False, "fps": 0.0, "frameCount": 0, "durationSeconds": 0.0}
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    cap.release()
    duration = round(frames / fps, 1) if fps > 0 and frames > 0 else 0.0
    return {
        "valid": True,
        "fps": round(fps, 2),
        "frameCount": frames,
        "durationSeconds": duration,
        "width": width,
        "height": height,
    }


def create_app() -> FastAPI:
    settings = get_settings()
    logger = configure_logging(settings.log_level)
    pipeline = VisionPipeline(settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        pipeline.stop()

    app = FastAPI(
        title="Factory Workforce Monitoring - AI Engine",
        version="0.3.0",
        docs_url="/docs" if settings.app_env != "production" else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.pipeline = pipeline

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:4000",
        ],
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health_check() -> dict:
        status = pipeline.status()
        return {
            "status": "ok",
            "service": "ai-engine",
            "environment": settings.app_env,
            "cameraSource": status["sourceType"],
            "rawVideoStorage": settings.raw_video_storage,
            "running": status["running"],
            "cameraOnline": bool(status["camera"] and status["camera"]["online"]),
            "measuredFps": status["measuredFps"],
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @app.get("/status")
    def get_status() -> dict:
        return pipeline.status()

    @app.get("/camera/devices")
    def list_devices() -> dict:
        return {"devices": probe_local_webcams()}

    @app.get("/camera/demo-videos")
    def list_demo_videos() -> dict:
        videos: list[dict] = []
        for path in sorted(DEMO_UPLOADS_DIR.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if path.is_file() and path.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS:
                meta = _probe_video_metadata(path)
                videos.append(
                    {
                        "filename": path.name,
                        "sizeBytes": path.stat().st_size,
                        **meta,
                    }
                )
        return {"videos": videos}

    @app.post("/camera/upload-demo-video")
    async def upload_demo_video(file: UploadFile = File(...)) -> dict:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Missing filename")

        safe_name = _safe_video_filename(file.filename)
        dest = (DEMO_UPLOADS_DIR / safe_name).resolve()
        if DEMO_UPLOADS_DIR.resolve() not in dest.parents:
            raise HTTPException(status_code=400, detail="Invalid upload path")

        total_bytes = 0
        try:
            with dest.open("wb") as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > MAX_DEMO_VIDEO_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail="Demo video exceeds 150 MB limit",
                        )
                    out.write(chunk)
        except Exception:
            dest.unlink(missing_ok=True)
            raise

        meta = _probe_video_metadata(dest)
        if not meta["valid"] or meta["frameCount"] <= 0:
            dest.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Uploaded file is not a readable video")

        return {
            "filename": safe_name,
            "originalName": file.filename,
            "sizeBytes": total_bytes,
            **meta,
        }

    @app.post("/camera/start")
    def start_camera(body: StartCameraRequest) -> dict:
        try:
            return pipeline.start(
                camera_index=body.cameraIndex,
                camera_id=body.cameraId,
                zone_task_type=body.zoneTaskType,
                source_type=body.sourceType,
                video_filename=body.videoFilename,
                loop_video=body.loopVideo,
                stationary_candidate_seconds=body.stationaryCandidateSeconds,
                inactivity_validation_seconds=body.inactivityValidationSeconds,
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/camera/stop")
    def stop_camera() -> dict:
        return pipeline.stop()

    @app.get("/tracks")
    def get_tracks() -> dict:
        status = pipeline.status()
        return {
            "trackingSessionId": status["trackingSessionId"],
            "tracks": status["tracks"],
        }

    @app.post("/identity/verify-local")
    def verify_local_identity(body: VerifyLocalTrackRequest) -> dict:
        return pipeline.verify_track_local(
            track_id=body.trackId,
            worker_id=body.workerId,
            worker_label=body.workerLabel,
        )

    @app.get("/snapshot.jpg")
    def snapshot_jpeg() -> Response:
        jpeg_bytes = pipeline.latest_jpeg_or_placeholder()
        return Response(content=jpeg_bytes, media_type="image/jpeg")

    @app.get("/stream")
    def mjpeg_stream() -> StreamingResponse:
        def generate():
            while True:
                frame_bytes = pipeline.latest_jpeg_or_placeholder()
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + frame_bytes + b"\r\n"
                )
                time.sleep(0.15)

        return StreamingResponse(
            generate(),
            media_type="multipart/x-mixed-replace; boundary=frame",
        )

    logger.info("AI engine application initialized", extra={"extra_data": {"env": settings.app_env}})
    return app


app = create_app()
