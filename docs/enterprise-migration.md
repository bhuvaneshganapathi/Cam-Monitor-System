# Enterprise CCTV & Edge AI Migration Blueprint

## Topology
- **CCTV / OT VLAN**: Approved factory IP cameras (RTSP). Office workstations must not route directly to camera management interfaces.
- **Edge AI VLAN**: Linux edge nodes running `ai-engine` with `CAMERA_SOURCE=rtsp`, secret-manager RTSP credentials, hardware decode / ONNX Runtime / GPU acceleration as benchmarked, and bounded local event buffering during WAN interruptions.
- **Application VLAN & DMZ**: Reverse proxy + WAF (`HTTPS 443`, TLS 1.3), central Node API + Socket.IO gateway behind mTLS / scoped node credentials.
- **Database VLAN**: Managed PostgreSQL on a private subnet with encrypted backups and least-privilege roles.

## Migration Checklist
1. Inventory RTSP camera streams, resolutions, FPS, locations, and owners.
2. Complete employee notice, privacy/retention approvals, and legal/HR policy review before live monitoring.
3. Deploy one edge pilot node with `RTSPSource`, calibrate workstation `camera_zones`, and validate inference latency/thermal headroom.
4. Replace manual track verification with RFID/QR badge events (`worker_badges`) and workstation check-in where feasible.
5. Enforce mTLS, key rotation (`kid` in JWT), and WAN-outage replay tests before multi-area rollout.
