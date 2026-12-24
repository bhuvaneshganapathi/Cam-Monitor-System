import os
import cv2

from app.camera.base import CameraSource
from app.camera.rtsp import RTSPSource
from app.camera.webcam import WebcamSource


def create_camera_source(
    source_type: str,
    camera_index: int = 0,
    rtsp_url: str = "",
    width: int = 640,
    height: int = 360,
) -> CameraSource:
    if source_type.lower() == "rtsp":
        return RTSPSource(rtsp_url=rtsp_url, width=width, height=height)
    return WebcamSource(device_index=camera_index, width=width, height=height)


def probe_local_webcams(max_devices: int = 3) -> list[dict]:
    available: list[dict] = []
    backend = cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY
    for idx in range(max_devices):
        cap = cv2.VideoCapture(idx, backend)
        if cap.isOpened():
            available.append({"index": idx, "label": f"Camera {idx}"})
        cap.release()
    return available
