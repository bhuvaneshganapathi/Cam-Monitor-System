import time
import numpy as np

from app.detection.detector import YoloPersonTracker


def main() -> None:
    tracker = YoloPersonTracker()
    assert tracker.ensure_loaded(), f"Failed to load YOLO model: {tracker.load_error}"
    frame = np.zeros((360, 640, 3), dtype=np.uint8)

    # Warmup
    tracker.detect_and_track(frame)

    timings: list[float] = []
    for _ in range(5):
        t0 = time.perf_counter()
        tracker.detect_and_track(frame)
        timings.append((time.perf_counter() - t0) * 1000.0)

    avg_ms = sum(timings) / len(timings)
    print(f"YOLO+ByteTrack CPU avg latency: {avg_ms:.1f} ms ({1000.0 / avg_ms:.1f} max FPS)")


if __name__ == "__main__":
    main()
