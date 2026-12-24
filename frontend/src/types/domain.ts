export type RoleName =
  | 'SUPER_ADMIN'
  | 'FACTORY_ADMIN'
  | 'SUPERVISOR'
  | 'SYSTEM_OPERATOR'
  | 'WORKER';

export type TimerState =
  | 'NOT_STARTED'
  | 'ACTIVE'
  | 'IDLE_PENDING'
  | 'PAUSED_INACTIVE'
  | 'ON_BREAK'
  | 'REVIEW_REQUIRED'
  | 'COMPLETED';

export interface AuthUser {
  userId: string;
  email: string;
  fullName: string;
  roles: RoleName[];
  permissions: string[];
  factoryIds: string[];
  departmentIds: string[];
  workerId: string | null;
  isSuperAdmin: boolean;
  mustChangePassword?: boolean;
}

export interface IntervalSummary {
  activeSeconds: number;
  closedActiveSeconds?: number;
  breakSeconds: number;
  pausedInactiveSeconds: number;
  openIntervalStartedAt: string | null;
  openIntervalType: 'ACTIVE' | 'BREAK' | 'PAUSED_INACTIVE' | null;
}

export interface WorkerRecord {
  id: string;
  factoryId: string;
  departmentId: string;
  workstationId: string | null;
  shiftId: string | null;
  employeeCode: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  department?: { id: string; name: string };
  workstation?: { id: string; name: string; code: string } | null;
  shift?: { id: string; name: string; startTime: string; endTime: string } | null;
  badges?: Array<{ id: string; badgeUid: string; issuedAt: string }>;
  attendanceRecords?: Array<{ id: string; checkInAt: string; status: string }>;
  activeTimer?: {
    sessionId: string | null;
    status: TimerState;
    totals: IntervalSummary;
  } | null;
}

export interface CameraRecord {
  id: string;
  factoryId: string;
  code: string;
  name: string;
  sourceType: 'WEBCAM' | 'RTSP';
  deviceIndex: number | null;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'DISABLED';
  lastSeenAt: string | null;
  trackingSessions?: Array<{ id: string; startedAt: string; modelVersion: string; status: string }>;
  workerAssignments?: Array<{
    id: string;
    trackId: string;
    trackingSessionId: string;
    identityStatus: string;
    worker: { id: string; employeeCode: string; name: string };
  }>;
}

export interface AlertRecord {
  id: string;
  factoryId: string;
  workerId: string | null;
  cameraId: string | null;
  alertType: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISMISSED';
  title: string;
  message: string;
  resolutionReason: string | null;
  createdAt: string;
  worker?: { id: string; employeeCode: string; name: string } | null;
  camera?: { id: string; code: string; name: string } | null;
}

export interface ReportRow {
  workerId: string;
  employeeCode: string;
  workerName: string;
  department: string;
  attendanceCount: number;
  sessionCount: number;
  activeSeconds: number;
  breakSeconds: number;
  pausedInactiveSeconds: number;
  alertCount: number;
}

export interface AiTrackItem {
  trackId: string;
  bbox: number[];
  confidence: number;
  identityStatus: 'VERIFIED' | 'UNVERIFIED' | 'AMBIGUOUS';
  workerId: string | null;
  workerLabel: string | null;
  activity: string;
}
