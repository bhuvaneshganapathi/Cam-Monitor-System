from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

DEFAULT_MODEL_PATH = Path(__file__).resolve().parents[2] / "models" / "yolo11n.pt"


@dataclass
class TrackedPerson:
    track_id: str
    bbox: tuple[int, int, int, int]  # x1, y1, x2, y2
    confidence: float


class YoloPersonTracker:
    """CPU-friendly Ultralytics YOLO nano + ByteTrack person tracker."""

    def __init__(
        self,
        model_name: str = str(DEFAULT_MODEL_PATH),
        conf_threshold: float = 0.4,
        imgsz: int = 416,
    ) -> None:
        self.model_name = model_name
        self.conf_threshold = conf_threshold
        self.imgsz = imgsz
        self._model = None
        self._load_error: Optional[str] = None
        self.model_version = f"{model_name}-bytetrack-cpu"

    def ensure_loaded(self) -> bool:
        if self._model is not None:
            return True
        try:
            from ultralytics import YOLO  # lazy import so tests without weights stay fast

            self._model = YOLO(self.model_name)
            self._load_error = None
            return True
        except Exception as exc:
            self._load_error = str(exc)
            return False

    @property
    def load_error(self) -> Optional[str]:
        return self._load_error

    def reset_tracker(self) -> None:
        if self._model is not None and hasattr(self._model, "predictor"):
            self._model.predictor = None

    def detect_and_track(self, frame: np.ndarray) -> list[TrackedPerson]:
        if not self.ensure_loaded():
            return []

        results = self._model.track(
            source=frame,
            persist=True,
            classes=[0],  # COCO class 0 = person
            conf=self.conf_threshold,
            imgsz=self.imgsz,
            device="cpu",
            tracker="bytetrack.yaml",
            verbose=False,
        )

        detections: list[TrackedPerson] = []
        if not results:
            return detections

        boxes = results[0].boxes
        if boxes is None or len(boxes) == 0:
            return detections

        xyxy_list = boxes.xyxy.cpu().numpy()
        conf_list = boxes.conf.cpu().numpy()
        id_list = boxes.id.cpu().numpy() if boxes.id is not None else [None] * len(xyxy_list)

        for idx, (coords, conf, raw_id) in enumerate(zip(xyxy_list, conf_list, id_list)):
            x1, y1, x2, y2 = (int(coords[0]), int(coords[1]), int(coords[2]), int(coords[3]))
            track_id = (
                f"track-{int(raw_id)}" if raw_id is not None else f"untracked-{idx}"
            )
            detections.append(
                TrackedPerson(
                    track_id=track_id,
                    bbox=(x1, y1, x2, y2),
                    confidence=float(round(float(conf), 3)),
                )
            )
        return detections


def draw_overlays(
    frame: np.ndarray,
    tracks: list[TrackedPerson],
    identity_map: dict[str, dict],
    activity_map: dict[str, dict],
) -> np.ndarray:
    canvas = frame.copy()
    for det in tracks:
        x1, y1, x2, y2 = det.bbox
        ident = identity_map.get(det.track_id, {})
        act = activity_map.get(det.track_id, {})

        verified = ident.get("identityStatus") == "VERIFIED"
        worker_label = ident.get("workerLabel") or "Unverified"
        activity_label = act.get("activity", "UNKNOWN")

        if activity_label == "POSSIBLE_INACTIVITY":
            color = (0, 140, 255)  # amber
        elif verified:
            color = (34, 197, 94)  # emerald green
        else:
            color = (234, 179, 8)  # yellow

        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 3)
        header = f"{det.track_id} | {worker_label} ({det.confidence:.0%})"
        sub = f"Work Status: {activity_label}"

        label_w = min(canvas.shape[1] - x1, max(300, len(header) * 11))
        cv2.rectangle(canvas, (x1, max(0, y1 - 52)), (x1 + label_w, y1), color, -1)
        cv2.putText(
            canvas,
            header,
            (x1 + 8, max(18, y1 - 30)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.56,
            (15, 23, 42),
            2,
            cv2.LINE_AA,
        )
        cv2.putText(
            canvas,
            sub,
            (x1 + 8, max(36, y1 - 9)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (15, 23, 42),
            1,
            cv2.LINE_AA,
        )
    return canvas
