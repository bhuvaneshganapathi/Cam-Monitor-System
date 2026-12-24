# AI Vision & Activity Pipeline

1. **Capture (`app/camera/`)**: `CameraSource` abstracts `WebcamSource` (OpenCV Windows DirectShow) and `RTSPSource` (enterprise FFMPEG with credential redaction). Frames are held in a `maxlen=1` bounded queue in memory (`RAW_VIDEO_STORAGE=false`).
2. **Detection & Tracking (`app/detection/detector.py`)**: Ultralytics YOLO nano (`classes=[0]` person-only) + ByteTrack assigns session-scoped temporary IDs (`track-1`, `track-2`, ...).
3. **Motion Features (`app/motion/features.py`)**: Computes normalized bounding-box center displacement AND intra-box ROI pixel motion so stationary bench tasks with hand movement are distinguished from stillness.
4. **Activity Classification (`app/activity/classifier.py`)**: Evaluates temporal sliding windows (`3s` sampling, `10s` candidate, `5s` warning, `15s` validation, `2-3s` resume). Legitimate stationary zones (`QUALITY_INSPECTION`, `MACHINE_OPERATION`, `STATIONARY_WORK`) and low-confidence `UNKNOWN` states never raise inactivity pauses.
5. **Event Publishing (`app/events/publisher.py`)**: Emits UUID-idempotent JSON envelopes to `POST /api/v1/ai/events` with bounded offline retry buffering.
