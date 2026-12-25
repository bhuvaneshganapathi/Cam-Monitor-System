from collections import deque
from dataclasses import dataclass
from typing import Optional

from app.motion.features import MotionSample


@dataclass
class ActivityDecision:
    activity: str
    confidence: float
    evidence: dict
    should_emit: bool


class ActivityClassifier:
    """Temporal & context-aware activity evaluator with stationary-work safeguards."""

    def __init__(
        self,
        sampling_window_seconds: int = 3,
        stationary_candidate_seconds: int = 10,
        warning_period_seconds: int = 5,
        inactivity_validation_seconds: int = 15,
        resume_validation_seconds: int = 3,
        min_detection_confidence: float = 0.45,
    ) -> None:
        self.sampling_window_seconds = sampling_window_seconds
        self.stationary_candidate_seconds = stationary_candidate_seconds
        self.warning_period_seconds = warning_period_seconds
        self.inactivity_validation_seconds = inactivity_validation_seconds
        self.resume_validation_seconds = resume_validation_seconds
        self.min_detection_confidence = min_detection_confidence

        self._samples: dict[str, deque[MotionSample]] = {}
        self._low_motion_since: dict[str, Optional[float]] = {}
        self._active_since: dict[str, Optional[float]] = {}
        self._last_emitted_state: dict[str, str] = {}
        self._last_emitted_validated: dict[str, bool] = {}
        self._last_emitted_ts: dict[str, float] = {}

    def evaluate(
        self,
        track_id: str,
        detection_confidence: float,
        sample: MotionSample,
        zone_task_type: Optional[str] = None,
    ) -> ActivityDecision:
        if detection_confidence < self.min_detection_confidence:
            return ActivityDecision(
                activity="UNKNOWN",
                confidence=detection_confidence,
                evidence={"reason": "low_detection_confidence"},
                should_emit=self._should_emit(track_id, "UNKNOWN", sample.observed_at),
            )

        history = self._samples.setdefault(track_id, deque())
        history.append(sample)
        cutoff = sample.observed_at - float(self.sampling_window_seconds)
        while history and history[0].observed_at < cutoff:
            history.popleft()

        avg_disp = sum(s.displacement_ratio for s in history) / len(history)
        avg_roi = sum(s.roi_motion_score for s in history) / len(history)

        has_macro_movement = avg_disp >= 0.035
        has_micro_movement = avg_roi >= 0.015

        if has_macro_movement:
            self._low_motion_since[track_id] = None
            active_start = self._active_since.get(track_id) or sample.observed_at
            self._active_since[track_id] = active_start
            activity = "WALKING" if avg_disp >= 0.08 else "MATERIAL_HANDLING"
            return self._build_decision(track_id, activity, detection_confidence, avg_disp, avg_roi, sample.observed_at)

        if has_micro_movement:
            self._low_motion_since[track_id] = None
            active_start = self._active_since.get(track_id) or sample.observed_at
            self._active_since[track_id] = active_start
            activity = zone_task_type if zone_task_type in {
                "ASSEMBLY",
                "MACHINE_OPERATION",
                "QUALITY_INSPECTION",
            } else "ASSEMBLY"
            return self._build_decision(track_id, activity, detection_confidence, avg_disp, avg_roi, sample.observed_at)

        # Low movement observed: check legitimate stationary workstation context first!
        if zone_task_type in {"QUALITY_INSPECTION", "MACHINE_OPERATION", "STATIONARY_WORK"}:
            self._low_motion_since[track_id] = None
            return self._build_decision(
                track_id,
                "STATIONARY_WORK",
                detection_confidence,
                avg_disp,
                avg_roi,
                sample.observed_at,
                extra={"zoneTaskType": zone_task_type},
            )

        self._active_since[track_id] = None
        low_since = self._low_motion_since.get(track_id)
        if low_since is None:
            low_since = sample.observed_at
            self._low_motion_since[track_id] = low_since

        low_duration = sample.observed_at - low_since

        if low_duration < self.stationary_candidate_seconds:
            return self._build_decision(
                track_id,
                "STATIONARY_WORK",
                detection_confidence,
                avg_disp,
                avg_roi,
                sample.observed_at,
                extra={"lowDurationSec": round(low_duration, 1), "stage": "observing"},
            )

        sustained_validated = low_duration >= (
            self.stationary_candidate_seconds + self.inactivity_validation_seconds
        )
        return self._build_decision(
            track_id,
            "POSSIBLE_INACTIVITY",
            detection_confidence,
            avg_disp,
            avg_roi,
            sample.observed_at,
            extra={
                "lowDurationSec": round(low_duration, 1),
                "sustainedValidated": sustained_validated,
            },
        )

    def _should_emit(
        self,
        track_id: str,
        activity: str,
        now: float,
        validated: bool = False,
    ) -> bool:
        prev = self._last_emitted_state.get(track_id)
        prev_val = self._last_emitted_validated.get(track_id, False)
        last_ts = self._last_emitted_ts.get(track_id, 0.0)
        if prev != activity or (validated and not prev_val) or (now - last_ts) >= 5.0:
            self._last_emitted_state[track_id] = activity
            self._last_emitted_validated[track_id] = validated
            self._last_emitted_ts[track_id] = now
            return True
        return False

    def _build_decision(
        self,
        track_id: str,
        activity: str,
        confidence: float,
        avg_disp: float,
        avg_roi: float,
        now: float,
        extra: Optional[dict] = None,
    ) -> ActivityDecision:
        evidence = {
            "avgDisplacementRatio": round(avg_disp, 4),
            "avgRoiMotionScore": round(avg_roi, 4),
            **(extra or {}),
        }
        validated = bool(evidence.get("sustainedValidated", False))
        return ActivityDecision(
            activity=activity,
            confidence=round(confidence, 3),
            evidence=evidence,
            should_emit=self._should_emit(track_id, activity, now, validated=validated),
        )

    def prune(self, active_track_ids: set[str]) -> None:
        for store in (
            self._samples,
            self._low_motion_since,
            self._active_since,
            self._last_emitted_state,
            self._last_emitted_validated,
            self._last_emitted_ts,
        ):
            stale = [tid for tid in store if tid not in active_track_ids]
            for tid in stale:
                store.pop(tid, None)
