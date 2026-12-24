from contextlib import asynccontextmanager
from datetime import datetime, timezone
import time
from typing import Optional

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api.pipeline import VisionPipeline
from app.camera.factory import probe_local_webcams
from app.config.logging import configure_logging
from app.config.settings import get_settings


class StartCameraRequest(BaseModel):
    cameraIndex: Optional[int] = None
    cameraId: Optional[str] = None
    zoneTaskType: Optional[str] = None


class VerifyLocalTrackRequest(BaseModel):
    trackId: str
    workerId: str
    workerLabel: str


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
        version="0.2.0",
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
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health_check() -> dict:
        status = pipeline.status()
        return {
            "status": "ok",
            "service": "ai-engine",
            "environment": settings.app_env,
            "cameraSource": settings.camera_source,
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

    @app.post("/camera/start")
    def start_camera(body: StartCameraRequest) -> dict:
        return pipeline.start(
            camera_index=body.cameraIndex,
            camera_id=body.cameraId,
            zone_task_type=body.zoneTaskType,
        )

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
