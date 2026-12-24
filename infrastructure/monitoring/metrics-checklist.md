# Operational Monitoring & Alerting Checklist

- **Camera Health:** online/offline status, `frameAgeMs`, `reconnectCount`, `decodeErrors`.
- **AI Inference:** `measuredFps`, `inferenceMs`, `droppedFrames`, `bufferedEvents`, CPU/RAM utilization, `modelVersion`.
- **Backend API:** `/health`, `/api/v1/system/metrics`, request latency, Socket.IO active connections, event ingestion lag.
- **Database:** PostgreSQL connection pool, query latency, disk usage, verified backup & restore drills.
- **Quality & Fairness Metrics:** unverified track rate, review queue age, false-positive rate, supervisor override rate, timer correction rate.
