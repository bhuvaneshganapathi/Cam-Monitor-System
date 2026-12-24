from dataclasses import dataclass
from typing import Optional


@dataclass
class TrackIdentity:
    track_id: str
    worker_id: Optional[str]
    worker_label: Optional[str]
    identity_status: str  # VERIFIED | UNVERIFIED | AMBIGUOUS
    last_seen_at: float


class IdentityAssociationStore:
    """Session-scoped temporary track-to-worker mapping with ambiguity expiry."""

    def __init__(self, expiry_seconds: float = 5.0) -> None:
        self.expiry_seconds = expiry_seconds
        self._mappings: dict[str, TrackIdentity] = {}

    def verify(self, track_id: str, worker_id: str, worker_label: str, now: float) -> TrackIdentity:
        # Remove any existing active mapping for the same worker on a stale track
        for tid, item in list(self._mappings.items()):
            if item.worker_id == worker_id and tid != track_id:
                del self._mappings[tid]

        entry = TrackIdentity(
            track_id=track_id,
            worker_id=worker_id,
            worker_label=worker_label,
            identity_status="VERIFIED",
            last_seen_at=now,
        )
        self._mappings[track_id] = entry
        return entry

    def mark_seen(self, track_id: str, now: float) -> TrackIdentity:
        entry = self._mappings.get(track_id)
        if entry is None:
            return TrackIdentity(
                track_id=track_id,
                worker_id=None,
                worker_label=None,
                identity_status="UNVERIFIED",
                last_seen_at=now,
            )
        if (now - entry.last_seen_at) > self.expiry_seconds:
            entry.identity_status = "AMBIGUOUS"
            entry.worker_id = None
            entry.worker_label = None
        entry.last_seen_at = now
        return entry

    def expire_missing(self, active_track_ids: set[str], now: float) -> list[TrackIdentity]:
        expired: list[TrackIdentity] = []
        for tid, entry in list(self._mappings.items()):
            if tid not in active_track_ids and (now - entry.last_seen_at) > self.expiry_seconds:
                entry.identity_status = "AMBIGUOUS"
                expired.append(entry)
                del self._mappings[tid]
        return expired

    def clear(self) -> None:
        self._mappings.clear()

    def snapshot(self) -> dict[str, dict]:
        return {
            tid: {
                "trackId": entry.track_id,
                "workerId": entry.worker_id,
                "workerLabel": entry.worker_label,
                "identityStatus": entry.identity_status,
            }
            for tid, entry in self._mappings.items()
        }
