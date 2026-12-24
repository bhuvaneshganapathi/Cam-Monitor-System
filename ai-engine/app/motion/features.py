from dataclasses import dataclass
from typing import Optional

import cv2
import numpy as np


@dataclass
class MotionSample:
    displacement_ratio: float
    roi_motion_score: float
    observed_at: float


class MotionFeatureExtractor:
    """Computes normalized body displacement and intra-box ROI micro-motion."""

    def __init__(self) -> None:
        self._prev_boxes: dict[str, tuple[int, int, int, int]] = {}
        self._prev_rois: dict[str, np.ndarray] = {}

    def compute(
        self,
        track_id: str,
        frame: np.ndarray,
        bbox: tuple[int, int, int, int],
        observed_at: float,
    ) -> MotionSample:
        h_img, w_img = frame.shape[:2]
        x1 = max(0, min(w_img - 1, bbox[0]))
        y1 = max(0, min(h_img - 1, bbox[1]))
        x2 = max(x1 + 1, min(w_img, bbox[2]))
        y2 = max(y1 + 1, min(h_img, bbox[3]))

        box_h = max(1, y2 - y1)
        cx = (x1 + x2) / 2.0
        cy = (y1 + y2) / 2.0

        displacement_ratio = 0.0
        prev_box = self._prev_boxes.get(track_id)
        if prev_box is not None:
            pcx = (prev_box[0] + prev_box[2]) / 2.0
            pcy = (prev_box[1] + prev_box[3]) / 2.0
            dist = float(np.hypot(cx - pcx, cy - pcy))
            displacement_ratio = dist / float(box_h)

        roi = frame[y1:y2, x1:x2]
        gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY) if roi.ndim == 3 else roi
        resized = cv2.resize(gray, (48, 64))

        roi_motion_score = 0.0
        prev_roi = self._prev_rois.get(track_id)
        if prev_roi is not None:
            diff = cv2.absdiff(resized, prev_roi)
            # Normalized mean absolute pixel change inside person ROI (0..1)
            roi_motion_score = float(np.mean(diff) / 255.0)

        self._prev_boxes[track_id] = (x1, y1, x2, y2)
        self._prev_rois[track_id] = resized

        return MotionSample(
            displacement_ratio=round(displacement_ratio, 4),
            roi_motion_score=round(roi_motion_score, 4),
            observed_at=observed_at,
        )

    def prune(self, active_track_ids: set[str]) -> None:
        stale = [tid for tid in self._prev_boxes if tid not in active_track_ids]
        for tid in stale:
            self._prev_boxes.pop(tid, None)
            self._prev_rois.pop(tid, None)
