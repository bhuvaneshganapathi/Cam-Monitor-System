import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Coffee,
  Expand,
  Maximize2,
  Minimize2,
  Play,
  Square,
  Upload,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { AI_ENGINE_URL, aiApi, api, formatDuration } from '../services/api';
import type { AiTrackItem, CameraRecord, TimerState, WorkerRecord } from '../types/domain';

interface DemoVideoItem {
  filename: string;
  sizeBytes: number;
  fps: number;
  frameCount: number;
  durationSeconds: number;
  width?: number;
  height?: number;
}

type TimerFilter = 'ALL' | 'WORKING' | 'ATTENTION';

function getFriendlyTimerStatus(state: TimerState): {
  label: string;
  pillClass: string;
  cardClass: string;
} {
  switch (state) {
    case 'ACTIVE':
      return {
        label: 'Working',
        pillClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        cardClass: 'border-slate-200 border-l-4 border-l-emerald-500 bg-emerald-50/35',
      };
    case 'IDLE_PENDING':
      return {
        label: 'Idle Alert',
        pillClass: 'bg-amber-100 text-amber-900 border-amber-300',
        cardClass: 'border-amber-200 border-l-4 border-l-amber-500 bg-amber-50/50',
      };
    case 'PAUSED_INACTIVE':
      return {
        label: 'Paused (Idle)',
        pillClass: 'bg-rose-100 text-rose-800 border-rose-300',
        cardClass: 'border-rose-200 border-l-4 border-l-rose-500 bg-rose-50/40',
      };
    case 'ON_BREAK':
      return {
        label: 'On Break',
        pillClass: 'bg-sky-100 text-sky-800 border-sky-300',
        cardClass: 'border-sky-200 border-l-4 border-l-sky-500 bg-sky-50/40',
      };
    case 'REVIEW_REQUIRED':
      return {
        label: 'Needs Review',
        pillClass: 'bg-orange-100 text-orange-800 border-orange-300',
        cardClass: 'border-orange-200 border-l-4 border-l-orange-500 bg-orange-50/40',
      };
    case 'COMPLETED':
      return {
        label: 'Shift Ended',
        pillClass: 'bg-slate-200 text-slate-700 border-slate-300',
        cardClass: 'border-slate-200 border-l-4 border-l-slate-400 bg-slate-50/60',
      };
    default:
      return {
        label: 'Ready',
        pillClass: 'bg-slate-100 text-slate-700 border-slate-200',
        cardClass: 'border-slate-200 border-l-4 border-l-slate-300 bg-white',
      };
  }
}

function getFriendlyActivity(activity: string): string {
  switch (activity) {
    case 'ACTIVE_MOVEMENT':
    case 'MOVING':
      return 'Active Movement';
    case 'STATIONARY_TASK':
      return 'Working at Station';
    case 'POSSIBLE_INACTIVITY':
      return 'Possible Inactivity';
    case 'UNKNOWN':
      return 'Detecting Activity...';
    default:
      return activity
        .toLowerCase()
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
  }
}

function workerPriority(state: TimerState): number {
  switch (state) {
    case 'IDLE_PENDING':
    case 'REVIEW_REQUIRED':
      return 0;
    case 'ACTIVE':
      return 1;
    case 'ON_BREAK':
    case 'PAUSED_INACTIVE':
      return 2;
    case 'NOT_STARTED':
      return 3;
    default:
      return 4;
  }
}

function TotalTeamWorkTimer({ workers }: { workers: WorkerRecord[] }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const anyActive = workers.some(
    (w) =>
      w.activeTimer?.status === 'ACTIVE' &&
      w.activeTimer.totals?.openIntervalType === 'ACTIVE' &&
      Boolean(w.activeTimer.totals?.openIntervalStartedAt)
  );

  useEffect(() => {
    if (!anyActive) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [anyActive]);

  let totalSeconds = 0;
  for (const w of workers) {
    const t = w.activeTimer;
    if (!t?.totals) continue;
    if (
      t.status === 'ACTIVE' &&
      t.totals.openIntervalType === 'ACTIVE' &&
      t.totals.openIntervalStartedAt &&
      t.totals.closedActiveSeconds !== undefined
    ) {
      const openSec = Math.max(
        0,
        Math.floor((nowMs - new Date(t.totals.openIntervalStartedAt).getTime()) / 1000)
      );
      totalSeconds += Math.max(t.totals.activeSeconds, t.totals.closedActiveSeconds + openSec);
    } else {
      totalSeconds += t.totals.activeSeconds;
    }
  }

  return <span className="font-mono font-extrabold">{formatDuration(totalSeconds)}</span>;
}

export function LiveCameraPage() {
  const queryClient = useQueryClient();
  const videoStageRef = useRef<HTMLDivElement | null>(null);

  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [sourceType, setSourceType] = useState<'webcam' | 'video'>('video');
  const [deviceIndex, setDeviceIndex] = useState<number>(0);
  const [selectedVideo, setSelectedVideo] = useState<string>('');
  const [loopVideo, setLoopVideo] = useState<boolean>(true);
  const [zoneTaskType, setZoneTaskType] = useState<string>('ASSEMBLY');
  const [idleThresholdSec, setIdleThresholdSec] = useState<number>(10);
  const [cinemaFullWidth, setCinemaFullWidth] = useState<boolean>(false);
  const [timerFilter, setTimerFilter] = useState<TimerFilter>('ALL');
  const [verifyWorkerByTrack, setVerifyWorkerByTrack] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: cameras = [] } = useQuery<CameraRecord[]>({
    queryKey: ['cameras'],
    queryFn: async () => (await api.get('/cameras')).data.data,
    refetchInterval: 3000,
  });

  const { data: workers = [] } = useQuery<WorkerRecord[]>({
    queryKey: ['workers'],
    queryFn: async () => (await api.get('/workers')).data.data,
    refetchInterval: 2000,
  });

  const { data: devicesData } = useQuery({
    queryKey: ['ai-devices'],
    queryFn: async () => (await aiApi.get('/camera/devices')).data,
  });

  const { data: demoVideosData } = useQuery<{ videos: DemoVideoItem[] }>({
    queryKey: ['ai-demo-videos'],
    queryFn: async () => (await aiApi.get('/camera/demo-videos')).data,
  });

  const { data: aiStatus } = useQuery({
    queryKey: ['ai-status'],
    queryFn: async () => (await aiApi.get('/status')).data,
    refetchInterval: 1000,
  });

  const activeCamId = selectedCameraId || cameras[0]?.id || '';
  const demoVideos = demoVideosData?.videos ?? [];
  const activeVideoFilename = selectedVideo || demoVideos[0]?.filename || '';

  const handleToggleBrowserFullscreen = async () => {
    const el = videoStageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Fallback gracefully if fullscreen API is restricted by browser policy
      setCinemaFullWidth((v) => !v);
    }
  };

  const handleUploadVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await aiApi.post('/camera/upload-demo-video', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
      });
      setSelectedVideo(res.data.filename);
      setSourceType('video');
      setFeedback(
        `Video "${res.data.originalName}" (${res.data.durationSeconds}s) ready. Click Start Tracking.`
      );
      queryClient.invalidateQueries({ queryKey: ['ai-demo-videos'] });
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to upload video');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const startMutation = useMutation({
    mutationFn: async () => {
      if (sourceType === 'video' && !activeVideoFilename) {
        throw new Error('Upload or select a video first');
      }
      return (
        await aiApi.post('/camera/start', {
          sourceType,
          cameraIndex: deviceIndex,
          cameraId: activeCamId,
          zoneTaskType: zoneTaskType || null,
          stationaryCandidateSeconds: idleThresholdSec,
          ...(sourceType === 'video'
            ? { videoFilename: activeVideoFilename, loopVideo }
            : {}),
        })
      ).data;
    },
    onSuccess: () => {
      setError(null);
      setFeedback(
        sourceType === 'video'
          ? `Tracking video "${activeVideoFilename}" live.`
          : 'Live webcam tracking started.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.detail || err?.message || 'Unable to start tracking'),
  });

  const stopMutation = useMutation({
    mutationFn: async () => (await aiApi.post('/camera/stop')).data,
    onSuccess: () => {
      setError(null);
      setFeedback('Camera tracking paused. Active work timers continue safely.');
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
    },
  });

  const verifyTrackMutation = useMutation({
    mutationFn: async ({
      trackId,
      workerId,
      autoStartTimer,
    }: {
      trackId: string;
      workerId: string;
      autoStartTimer: boolean;
    }) => {
      const worker = workers.find((w) => w.id === workerId);
      const trackingSessionId = aiStatus?.trackingSessionId;
      if (!activeCamId || !trackingSessionId || !worker) {
        throw new Error('Choose an employee from the dropdown first');
      }

      await api.post(`/cameras/${activeCamId}/verify-track`, {
        workerId,
        trackingSessionId,
        trackId,
      });

      await aiApi.post('/identity/verify-local', {
        trackId,
        workerId: worker.id,
        workerLabel: `${worker.employeeCode} ${worker.name}`,
      });

      if (autoStartTimer) {
        const checkedIn = (worker.attendanceRecords?.length ?? 0) > 0;
        if (!checkedIn) {
          await api.post('/attendance/check-in', { workerId: worker.id });
        }
        const tState = worker.activeTimer?.status ?? 'NOT_STARTED';
        if (tState === 'NOT_STARTED' || tState === 'COMPLETED') {
          await api.post('/timers/start', {
            workerId: worker.id,
            reason: `Linked on camera (${trackId})`,
          });
        } else if (
          tState === 'PAUSED_INACTIVE' ||
          tState === 'ON_BREAK' ||
          tState === 'IDLE_PENDING'
        ) {
          await api.post('/timers/resume', {
            workerId: worker.id,
            reason: `Resumed from camera link (${trackId})`,
          });
        }
      }
    },
    onSuccess: (_data, vars) => {
      setError(null);
      setFeedback(
        vars.autoStartTimer
          ? 'Employee linked to camera track and work timer started.'
          : 'Employee linked to camera track.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.error?.message || err?.message || 'Verification failed'),
  });

  const directStartWorkMutation = useMutation({
    mutationFn: async (worker: WorkerRecord) => {
      const checkedIn = (worker.attendanceRecords?.length ?? 0) > 0;
      if (!checkedIn) {
        await api.post('/attendance/check-in', { workerId: worker.id });
      }
      await api.post('/timers/start', {
        workerId: worker.id,
        reason: 'Started directly from Work & Timer Monitor',
      });
    },
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.error?.message || err?.message || 'Unable to start work timer'),
  });

  const timerAction = useMutation({
    mutationFn: async ({
      path,
      workerId,
      reason,
    }: {
      path: string;
      workerId: string;
      reason?: string;
    }) => api.post(`/timers/${path}`, { workerId, ...(reason ? { reason } : {}) }),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.error?.message || err?.message || 'Unable to update timer'),
  });

  const tracks: AiTrackItem[] = aiStatus?.tracks ?? [];
  const devices: Array<{ index: number; label: string }> = devicesData?.devices ?? [
    { index: 0, label: 'Default Webcam (0)' },
  ];

  const trackByWorkerId = new Map<string, AiTrackItem>();
  for (const t of tracks) {
    if (t.workerId && t.identityStatus === 'VERIFIED') {
      trackByWorkerId.set(t.workerId, t);
    }
  }

  const unverifiedTracks = tracks.filter((t) => t.identityStatus !== 'VERIFIED');
  const activeWorkersCount = workers.filter((w) => w.activeTimer?.status === 'ACTIVE').length;
  const onBreakCount = workers.filter((w) => w.activeTimer?.status === 'ON_BREAK').length;
  const idleAlertCount = workers.filter((w) => {
    const s = w.activeTimer?.status;
    return s === 'IDLE_PENDING' || s === 'PAUSED_INACTIVE' || s === 'REVIEW_REQUIRED';
  }).length;
  const attentionCount = onBreakCount + idleAlertCount;

  const sortedWorkers = [...workers].sort((a, b) => {
    const diff =
      workerPriority(a.activeTimer?.status ?? 'NOT_STARTED') -
      workerPriority(b.activeTimer?.status ?? 'NOT_STARTED');
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name);
  });

  const visibleWorkers = sortedWorkers.filter((w) => {
    const s = w.activeTimer?.status ?? 'NOT_STARTED';
    if (timerFilter === 'WORKING') return s === 'ACTIVE';
    if (timerFilter === 'ATTENTION') {
      return (
        s === 'ON_BREAK' || s === 'IDLE_PENDING' || s === 'PAUSED_INACTIVE' || s === 'REVIEW_REQUIRED'
      );
    }
    return true;
  });

  const step1Done = sourceType === 'webcam' || Boolean(activeVideoFilename);
  const step2Done = Boolean(aiStatus?.running);
  const step3Done = activeWorkersCount > 0;

  const renderWorkerCards = () => (
    <>
      {visibleWorkers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-500">
          No employees match this filter yet.
        </div>
      ) : (
        visibleWorkers.map((w) => {
          const liveTrack = trackByWorkerId.get(w.id);
          const tState: TimerState = w.activeTimer?.status ?? 'NOT_STARTED';
          const statusMeta = getFriendlyTimerStatus(tState);
          const checkedIn = (w.attendanceRecords?.length ?? 0) > 0;
          const activeSec = w.activeTimer?.totals?.activeSeconds ?? 0;
          const breakSec = w.activeTimer?.totals?.breakSeconds ?? 0;
          const totalTrackedSec = Math.max(1, activeSec + breakSec);
          const workPct = Math.round((activeSec / totalTrackedSec) * 100);

          return (
            <div
              key={w.id}
              className={`rounded-xl border p-3.5 shadow-xs transition ${statusMeta.cardClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      to={`/workers/${w.id}`}
                      className="truncate text-sm font-bold text-slate-900 hover:text-sky-700 hover:underline"
                    >
                      {w.name}
                    </Link>
                    {liveTrack && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                        On Camera ({liveTrack.trackId})
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    <span className="font-mono">{w.employeeCode}</span>
                    {w.workstation?.code ? ` • ${w.workstation.code}` : ''}
                    {w.shift?.name ? ` • ${w.shift.name}` : ''}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.pillClass}`}
                >
                  {statusMeta.label}
                </span>
              </div>

              <div className="mt-2.5 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Active Work Time
                  </div>
                  <div className="text-2xl leading-tight text-slate-950">
                    <LiveTimerDisplay
                      totals={w.activeTimer?.totals}
                      isActive={tState === 'ACTIVE'}
                    />
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Live Activity
                  </div>
                  <div
                    className={`mt-0.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${
                      liveTrack?.activity === 'POSSIBLE_INACTIVITY'
                        ? 'bg-amber-100 text-amber-900'
                        : liveTrack
                          ? 'bg-sky-100 text-sky-800'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    <Activity className="h-3 w-3" />
                    {liveTrack
                      ? getFriendlyActivity(liveTrack.activity)
                      : checkedIn
                        ? 'Checked in (Off camera)'
                        : 'Not started'}
                  </div>
                </div>
              </div>

              <div className="mt-2.5">
                <div className="mb-1 flex justify-between text-[11px] text-slate-500">
                  <span>Work vs Break ratio</span>
                  <span>Break: {formatDuration(breakSec)}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full ${
                      tState === 'ACTIVE' ? 'bg-emerald-500' : 'bg-sky-500'
                    }`}
                    style={{ width: `${activeSec === 0 && breakSec === 0 ? 0 : workPct}%` }}
                  />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(tState === 'NOT_STARTED' || tState === 'COMPLETED') && (
                    <button
                      type="button"
                      disabled={directStartWorkMutation.isPending}
                      onClick={() => directStartWorkMutation.mutate(w)}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" /> Start Work
                    </button>
                  )}
                  {tState === 'ACTIVE' && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          timerAction.mutate({
                            path: 'break',
                            workerId: w.id,
                            reason: 'Authorised break',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-700"
                      >
                        <Coffee className="h-3 w-3" /> Break
                      </button>
                      <button
                        type="button"
                        onClick={() => timerAction.mutate({ path: 'stop', workerId: w.id })}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <Square className="h-3 w-3" /> End Work
                      </button>
                    </>
                  )}
                  {(tState === 'ON_BREAK' ||
                    tState === 'PAUSED_INACTIVE' ||
                    tState === 'IDLE_PENDING') && (
                    <>
                      <button
                        type="button"
                        onClick={() => timerAction.mutate({ path: 'resume', workerId: w.id })}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Play className="h-3 w-3" /> Resume Work
                      </button>
                      <button
                        type="button"
                        onClick={() => timerAction.mutate({ path: 'stop', workerId: w.id })}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <Square className="h-3 w-3" /> End
                      </button>
                    </>
                  )}
                </div>

                <Link
                  to={`/workers/${w.id}`}
                  className="text-xs font-semibold text-sky-700 hover:underline"
                >
                  Individual Report &rarr;
                </Link>
              </div>
            </div>
          );
        })
      )}
    </>
  );

  const renderDetectedTracks = () => (
    <div className="space-y-2.5">
      {tracks.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
          Press <strong>Start Camera Tracking</strong> under the video to detect people in frame.
        </div>
      ) : (
        tracks.map((track) => {
          const isLinked = track.identityStatus === 'VERIFIED';
          return (
            <div
              key={track.trackId}
              className={`rounded-xl border p-3 text-xs ${
                isLinked
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-amber-300 bg-amber-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                    {track.trackId}
                  </span>
                  <span className="font-semibold text-slate-800">
                    {getFriendlyActivity(track.activity)}
                  </span>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    isLinked
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-200/80 text-amber-950'
                  }`}
                >
                  {isLinked ? 'Linked' : 'Unassigned'}
                </span>
              </div>

              {track.workerLabel ? (
                <div className="mt-1.5 flex items-center justify-between text-emerald-800">
                  <span className="font-bold">Assigned to: {track.workerLabel}</span>
                  <span className="text-[11px] text-slate-500">
                    {(track.confidence * 100).toFixed(0)}% match
                  </span>
                </div>
              ) : (
                <div className="mt-1 text-[11px] text-amber-900">
                  Pick who this person is to link live activity &amp; start their work timer (
                  {(track.confidence * 100).toFixed(0)}% detected).
                </div>
              )}

              <div className="mt-2 flex items-center gap-1.5">
                <select
                  aria-label={`Worker for ${track.trackId}`}
                  value={verifyWorkerByTrack[track.trackId] ?? track.workerId ?? ''}
                  onChange={(e) =>
                    setVerifyWorkerByTrack((prev) => ({
                      ...prev,
                      [track.trackId]: e.target.value,
                    }))
                  }
                  className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Choose employee...</option>
                  {workers
                    .filter((w) => w.status === 'ACTIVE')
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.employeeCode} - {w.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={
                    verifyTrackMutation.isPending ||
                    !(verifyWorkerByTrack[track.trackId] ?? track.workerId)
                  }
                  onClick={() => {
                    const wid = verifyWorkerByTrack[track.trackId] ?? track.workerId;
                    if (wid) {
                      verifyTrackMutation.mutate({
                        trackId: track.trackId,
                        workerId: wid,
                        autoStartTimer: true,
                      });
                    }
                  }}
                  className="shrink-0 rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isLinked ? 'Re-link' : 'Assign & Start'}
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {/* PRIORITY STRIP: Work & Timer KPI Overview right at top */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold text-emerald-800 uppercase">
              Working Right Now
            </div>
            <div className="text-2xl font-extrabold text-emerald-950">{activeWorkersCount}</div>
          </div>
          <div className="rounded-lg bg-emerald-600 p-2 text-white">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">
              Team Work Time Today
            </div>
            <div className="text-2xl text-slate-950">
              <TotalTeamWorkTimer workers={workers} />
            </div>
          </div>
          <div className="rounded-lg bg-slate-900 p-2 text-white">
            <Activity className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">
              People on Camera
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-950">{tracks.length}</span>
              {unverifiedTracks.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                  {unverifiedTracks.length} unassigned
                </span>
              )}
            </div>
          </div>
          <div className="rounded-lg bg-sky-600 p-2 text-white">
            <Users className="h-5 w-5" />
          </div>
        </div>

        <Link
          to="/alerts"
          className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 shadow-xs transition ${
            idleAlertCount > 0
              ? 'border-amber-300 bg-amber-50 hover:bg-amber-100/80'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">
              Breaks &amp; Idle Alerts
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-950">{attentionCount}</span>
              <span className="text-xs text-slate-600">
                {onBreakCount} break &bull; {idleAlertCount} alert
              </span>
            </div>
          </div>
          <div
            className={`rounded-lg p-2 text-white ${
              idleAlertCount > 0 ? 'bg-amber-500' : 'bg-slate-600'
            }`}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
        </Link>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
          {feedback}
        </div>
      )}

      {/* MAIN WORKSPACE: Massive Camera Stage Left + Priority Work & Timers Rail Right */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          cinemaFullWidth
            ? ''
            : 'xl:grid-cols-[minmax(0,1fr)_375px] 2xl:grid-cols-[minmax(0,1fr)_420px]'
        }`}
      >
        {/* LEFT: Huge 720p Camera View + Plain-English Controls */}
        <div className="space-y-3">
          <div
            ref={videoStageRef}
            className="relative overflow-hidden rounded-xl bg-slate-950 shadow-xl ring-1 ring-slate-900/20"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-xs text-slate-200">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-bold ${
                    aiStatus?.running
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      aiStatus?.running ? 'animate-pulse bg-emerald-400' : 'bg-slate-400'
                    }`}
                  />
                  {aiStatus?.running ? 'LIVE MONITORING' : 'STANDBY'}
                </span>
                <span className="truncate font-semibold text-white">
                  {aiStatus?.sourceType === 'video' && aiStatus?.videoFilename
                    ? aiStatus.videoFilename
                    : 'Live Webcam Feed'}
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="rounded bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
                  {tracks.length} {tracks.length === 1 ? 'person' : 'people'}
                </span>
                <span className="hidden text-slate-400 sm:inline">
                  {aiStatus?.measuredFps ?? 0} FPS
                </span>
                <button
                  type="button"
                  onClick={() => setCinemaFullWidth((v) => !v)}
                  title={cinemaFullWidth ? 'Dock timers beside video' : 'Expand video across full width'}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-slate-700"
                >
                  {cinemaFullWidth ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" /> Side Timers
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" /> Full Width
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleToggleBrowserFullscreen}
                  title="Open fullscreen camera view"
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  <Expand className="h-3.5 w-3.5" /> Fullscreen
                </button>
              </div>
            </div>

            <div className="relative bg-black">
              <img
                src={aiStatus?.running ? `${AI_ENGINE_URL}/stream` : `${AI_ENGINE_URL}/snapshot.jpg`}
                alt="Large live camera and employee work monitoring stream"
                className={`w-full bg-black object-contain ${
                  cinemaFullWidth
                    ? 'min-h-[540px] h-[calc(100vh-190px)] max-h-[86vh]'
                    : 'aspect-video min-h-[480px] h-[calc(100vh-245px)] max-h-[82vh]'
                }`}
              />

              {/* Subtle bottom-left live worker ticker inside video corner */}
              {workers.some((w) => w.activeTimer?.status === 'ACTIVE') && (
                <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex flex-wrap gap-2">
                  {workers
                    .filter((w) => w.activeTimer?.status === 'ACTIVE')
                    .slice(0, 5)
                    .map((w) => (
                      <div
                        key={w.id}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-950/80 px-3 py-1.5 text-xs text-white backdrop-blur-xs ring-1 ring-white/15"
                      >
                        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span className="font-semibold">{w.name}</span>
                        <span className="text-emerald-300">
                          <LiveTimerDisplay totals={w.activeTimer?.totals} isActive />
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>

          {/* Simple Guided Control Deck Under Video */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            {/* 1-2-3 Guided Progress Pills */}
            <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-xs">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
                  step1Done ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 1. Choose Video or Webcam
              </span>
              <span className="text-slate-300">&rarr;</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
                  step2Done ? 'bg-emerald-50 text-emerald-800' : 'bg-sky-50 text-sky-800'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 2. Start Live Tracking
              </span>
              <span className="text-slate-300">&rarr;</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
                  step3Done ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 3. Assign Person &amp; Monitor Timer
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    disabled={aiStatus?.running}
                    onClick={() => setSourceType('video')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold ${
                      sourceType === 'video' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-700'
                    }`}
                  >
                    <Video className="h-3.5 w-3.5" /> Uploaded Video
                  </button>
                  <button
                    type="button"
                    disabled={aiStatus?.running}
                    onClick={() => setSourceType('webcam')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold ${
                      sourceType === 'webcam' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-700'
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5" /> Live Webcam
                  </button>
                </div>

                {!aiStatus?.running ? (
                  <button
                    type="button"
                    onClick={() => startMutation.mutate()}
                    disabled={startMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Play className="h-4 w-4" /> Start Camera Tracking
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => stopMutation.mutate()}
                    disabled={stopMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-5 py-2 text-sm font-bold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Square className="h-4 w-4" /> Stop Camera
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-slate-600">
                  <span className="font-medium">Station:</span>
                  <select
                    aria-label="Registered Camera"
                    value={activeCamId}
                    onChange={(e) => setSelectedCameraId(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-800"
                  >
                    {cameras.map((cam) => (
                      <option key={cam.id} value={cam.id}>
                        {cam.name}
                      </option>
                    ))}
                  </select>
                </label>

                {sourceType === 'webcam' ? (
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span className="font-medium">Device:</span>
                    <select
                      aria-label="Local Camera Device"
                      value={deviceIndex}
                      onChange={(e) => setDeviceIndex(Number(e.target.value))}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-800"
                    >
                      {devices.map((d) => (
                        <option key={d.index} value={d.index}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <select
                      aria-label="Demo Video File"
                      value={activeVideoFilename}
                      onChange={(e) => setSelectedVideo(e.target.value)}
                      className="max-w-[210px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-800"
                    >
                      {demoVideos.length === 0 ? (
                        <option value="">No video uploaded yet</option>
                      ) : (
                        demoVideos.map((v) => (
                          <option key={v.filename} value={v.filename}>
                            {v.filename} ({v.durationSeconds}s)
                          </option>
                        ))
                      )}
                    </select>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
                      <Upload className="h-3.5 w-3.5" />
                      {uploading ? 'Uploading...' : 'Upload Video'}
                      <input
                        type="file"
                        accept=".mp4,.mov,.avi,.mkv,.webm"
                        onChange={handleUploadVideo}
                        disabled={uploading || aiStatus?.running}
                        className="hidden"
                      />
                    </label>
                    <label className="flex items-center gap-1 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={loopVideo}
                        onChange={(e) => setLoopVideo(e.target.checked)}
                      />
                      Repeat Loop
                    </label>
                  </>
                )}

                <label className="flex items-center gap-1.5 text-slate-600">
                  <span className="font-medium">Work Type:</span>
                  <select
                    aria-label="Workstation Context"
                    value={zoneTaskType}
                    onChange={(e) => setZoneTaskType(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-800"
                  >
                    <option value="ASSEMBLY">Assembly</option>
                    <option value="MACHINE_OPERATION">Machine Operation</option>
                    <option value="QUALITY_INSPECTION">Quality Check (Stationary OK)</option>
                    <option value="">General Floor (Idle Check)</option>
                  </select>
                </label>

                <label className="flex items-center gap-1.5 text-slate-600">
                  <span className="font-medium">Idle Alert:</span>
                  <select
                    aria-label="Inactivity Candidate Threshold"
                    value={idleThresholdSec}
                    onChange={(e) => setIdleThresholdSec(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-800"
                  >
                    <option value={10}>After 10s</option>
                    <option value={5}>After 5s (Fast Demo)</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* When Cinema Full Width is on, dock Live Work & Timers directly below video in wide grid */}
          {cinemaFullWidth && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Live Work &amp; Employee Timers ({workers.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Track active shift hours, breaks, and live camera work activity
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    {(['ALL', 'WORKING', 'ATTENTION'] as TimerFilter[]).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setTimerFilter(tab)}
                        className={`rounded-md px-2.5 py-1 font-semibold ${
                          timerFilter === tab
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {tab === 'ALL'
                          ? `All (${workers.length})`
                          : tab === 'WORKING'
                            ? `Working (${activeWorkersCount})`
                            : `Break/Idle (${attentionCount})`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{renderWorkerCards()}</div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      People Detected in Video ({tracks.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Link each person to their timer
                    </p>
                  </div>
                  <UserCheck className="h-4 w-4 text-sky-600" />
                </div>
                {renderDetectedTracks()}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT RAIL (Split View): Work & Timers Priority on Top + People Assignment */}
        {!cinemaFullWidth && (
          <div className="space-y-3">
            {/* PRIORITY 1: Unassigned person callout if someone new appears on camera */}
            {unverifiedTracks.length > 0 && (
              <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-extrabold text-amber-950">
                    Action Needed: {unverifiedTracks.length} Unassigned{' '}
                    {unverifiedTracks.length === 1 ? 'Person' : 'People'} in View
                  </div>
                  <UserCheck className="h-4 w-4 text-amber-700" />
                </div>
                <p className="mt-0.5 text-[11px] text-amber-900">
                  Pick the employee below to start monitoring their work timer automatically.
                </p>
                <div className="mt-2.5 space-y-2">
                  {unverifiedTracks.map((track) => (
                    <div
                      key={track.trackId}
                      className="rounded-lg border border-amber-200 bg-white p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-slate-900">{track.trackId}</span>
                        <span className="font-semibold text-sky-700">
                          {getFriendlyActivity(track.activity)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <select
                          aria-label={`Assign ${track.trackId}`}
                          value={verifyWorkerByTrack[track.trackId] ?? ''}
                          onChange={(e) =>
                            setVerifyWorkerByTrack((prev) => ({
                              ...prev,
                              [track.trackId]: e.target.value,
                            }))
                          }
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        >
                          <option value="">Choose employee...</option>
                          {workers
                            .filter((w) => w.status === 'ACTIVE')
                            .map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.employeeCode} - {w.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={
                            verifyTrackMutation.isPending || !verifyWorkerByTrack[track.trackId]
                          }
                          onClick={() => {
                            const wid = verifyWorkerByTrack[track.trackId];
                            if (wid) {
                              verifyTrackMutation.mutate({
                                trackId: track.trackId,
                                workerId: wid,
                                autoStartTimer: true,
                              });
                            }
                          }}
                          className="shrink-0 rounded-md bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Assign &amp; Start
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* PRIORITY 2: Live Employee Timers & Work Monitor */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Work &amp; Timer Monitor
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Live server-verified shift timers &amp; work activity
                  </p>
                </div>
                <Link to="/reports" className="text-xs font-semibold text-sky-700 hover:underline">
                  All Reports
                </Link>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                {(['ALL', 'WORKING', 'ATTENTION'] as TimerFilter[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTimerFilter(tab)}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      timerFilter === tab
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {tab === 'ALL'
                      ? `All (${workers.length})`
                      : tab === 'WORKING'
                        ? `Working (${activeWorkersCount})`
                        : `Break/Idle (${attentionCount})`}
                  </button>
                ))}
              </div>

              <div className="mt-3 max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                {renderWorkerCards()}
              </div>
            </div>

            {/* PRIORITY 3: All Camera Tracks Overview */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    All Camera Tracks ({tracks.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Link or re-assign tracked people to employees
                  </p>
                </div>
                <UserCheck className="h-4 w-4 text-sky-600" />
              </div>

              <div className="mt-3 max-h-60 overflow-y-auto pr-1">{renderDetectedTracks()}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
