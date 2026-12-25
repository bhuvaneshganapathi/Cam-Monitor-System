import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  Maximize2,
  Minimize2,
  Play,
  Square,
  Upload,
  UserCheck,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { StatusBadge } from '../components/StatusBadge';
import { AI_ENGINE_URL, aiApi, api, formatDuration } from '../services/api';
import type { AiTrackItem, CameraRecord, WorkerRecord } from '../types/domain';

interface DemoVideoItem {
  filename: string;
  sizeBytes: number;
  fps: number;
  frameCount: number;
  durationSeconds: number;
  width?: number;
  height?: number;
}

export function LiveCameraPage() {
  const queryClient = useQueryClient();
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [sourceType, setSourceType] = useState<'webcam' | 'video'>('video');
  const [deviceIndex, setDeviceIndex] = useState<number>(0);
  const [selectedVideo, setSelectedVideo] = useState<string>('');
  const [loopVideo, setLoopVideo] = useState<boolean>(true);
  const [zoneTaskType, setZoneTaskType] = useState<string>('ASSEMBLY');
  const [idleThresholdSec, setIdleThresholdSec] = useState<number>(10);
  const [cinemaFullWidth, setCinemaFullWidth] = useState<boolean>(false);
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
    refetchInterval: 2500,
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
        `Uploaded "${res.data.originalName}" (${res.data.durationSeconds}s). Click Start Tracking to begin.`
      );
      queryClient.invalidateQueries({ queryKey: ['ai-demo-videos'] });
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to upload demo video');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const startMutation = useMutation({
    mutationFn: async () => {
      if (sourceType === 'video' && !activeVideoFilename) {
        throw new Error('Upload or select a demo video first');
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
          ? `Tracking demo video: ${activeVideoFilename}`
          : 'Live webcam tracking started.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.detail || err?.message || 'Unable to start stream'),
  });

  const stopMutation = useMutation({
    mutationFn: async () => (await aiApi.post('/camera/stop')).data,
    onSuccess: () => {
      setError(null);
      setFeedback('Stream stopped. Employee timers remain safely preserved.');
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
        throw new Error('Select a camera and employee first');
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
            reason: `Verified on camera (${trackId})`,
          });
        } else if (
          tState === 'PAUSED_INACTIVE' ||
          tState === 'ON_BREAK' ||
          tState === 'IDLE_PENDING'
        ) {
          await api.post('/timers/resume', {
            workerId: worker.id,
            reason: `Resumed on verification (${trackId})`,
          });
        }
      }
    },
    onSuccess: (_data, vars) => {
      setError(null);
      setFeedback(
        vars.autoStartTimer
          ? 'Employee verified and work timer started.'
          : 'Employee verified on track.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.error?.message || err?.message || 'Verification failed'),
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
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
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

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
          {feedback}
        </div>
      )}

      {/* YouTube Theater-Style Layout: Big Video Stage Left + Live People & Timers Rail Right */}
      <div
        className={`grid grid-cols-1 gap-5 ${
          cinemaFullWidth ? '' : 'xl:grid-cols-[minmax(0,1fr)_390px]'
        }`}
      >
        {/* LEFT STAGE: Large Video Player + Action Bar Underneath */}
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-slate-950 shadow-lg ring-1 ring-slate-900/10">
            <div className="flex items-center justify-between bg-slate-900/90 px-4 py-2 text-xs text-slate-200">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold ${
                    aiStatus?.running
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      aiStatus?.running ? 'animate-pulse bg-emerald-400' : 'bg-slate-400'
                    }`}
                  />
                  {aiStatus?.running ? 'TRACKING LIVE' : 'STANDBY'}
                </span>
                <span className="font-medium">
                  {aiStatus?.sourceType === 'video' && aiStatus?.videoFilename
                    ? aiStatus.videoFilename
                    : 'Webcam Feed'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span>
                  People in view: <strong className="text-white">{tracks.length}</strong>
                </span>
                <span>
                  {aiStatus?.measuredFps ?? 0} FPS ({aiStatus?.inferenceMs ?? 0} ms)
                </span>
                <button
                  type="button"
                  onClick={() => setCinemaFullWidth((v) => !v)}
                  title={cinemaFullWidth ? 'Show side panel' : 'Expand theater view'}
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {cinemaFullWidth ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" /> Split View
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" /> Theater Wide
                    </>
                  )}
                </button>
              </div>
            </div>

            <img
              src={aiStatus?.running ? `${AI_ENGINE_URL}/stream` : `${AI_ENGINE_URL}/snapshot.jpg`}
              alt="Large camera and activity tracking view"
              className={`w-full bg-black object-contain ${
                cinemaFullWidth ? 'max-h-[78vh] min-h-[520px]' : 'aspect-video min-h-[440px] max-h-[72vh]'
              }`}
            />
          </div>

          {/* YouTube-style Title & Control Bar Directly Below Video */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Live People Activity &amp; Work-Time Monitor
                </h2>
                <p className="text-xs text-slate-500">
                  Choose Demo Video or Live Webcam, click Start Tracking, then assign detected people to start their timers.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    disabled={aiStatus?.running}
                    onClick={() => setSourceType('video')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                      sourceType === 'video' ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-700'
                    }`}
                  >
                    <Video className="h-3.5 w-3.5" /> Demo Video
                  </button>
                  <button
                    type="button"
                    disabled={aiStatus?.running}
                    onClick={() => setSourceType('webcam')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                      sourceType === 'webcam' ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-700'
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5" /> Webcam
                  </button>
                </div>

                {!aiStatus?.running ? (
                  <button
                    type="button"
                    onClick={() => startMutation.mutate()}
                    disabled={startMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Play className="h-4 w-4" /> Start Tracking
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => stopMutation.mutate()}
                    disabled={stopMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Square className="h-4 w-4" /> Stop Tracking
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
              <select
                aria-label="Registered Camera"
                value={activeCamId}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                {cameras.map((cam) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.name} ({cam.code})
                  </option>
                ))}
              </select>

              {sourceType === 'webcam' ? (
                <select
                  aria-label="Local Camera Device"
                  value={deviceIndex}
                  onChange={(e) => setDeviceIndex(Number(e.target.value))}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {devices.map((d) => (
                    <option key={d.index} value={d.index}>
                      {d.label}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <select
                    aria-label="Demo Video File"
                    value={activeVideoFilename}
                    onChange={(e) => setSelectedVideo(e.target.value)}
                    className="max-w-xs rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {demoVideos.length === 0 ? (
                      <option value="">No demo videos uploaded</option>
                    ) : (
                      demoVideos.map((v) => (
                        <option key={v.filename} value={v.filename}>
                          {v.filename} ({v.durationSeconds}s)
                        </option>
                      ))
                    )}
                  </select>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100">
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
                  <label className="flex items-center gap-1 text-slate-600">
                    <input
                      type="checkbox"
                      checked={loopVideo}
                      onChange={(e) => setLoopVideo(e.target.checked)}
                    />
                    Loop
                  </label>
                </>
              )}

              <select
                aria-label="Workstation Context"
                value={zoneTaskType}
                onChange={(e) => setZoneTaskType(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="ASSEMBLY">Task: Assembly</option>
                <option value="MACHINE_OPERATION">Task: Machine Operation</option>
                <option value="QUALITY_INSPECTION">Task: Quality Inspection (Stationary)</option>
                <option value="">Task: Uncontextualized (Idle Detection)</option>
              </select>

              <select
                aria-label="Inactivity Candidate Threshold"
                value={idleThresholdSec}
                onChange={(e) => setIdleThresholdSec(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value={10}>Idle Alert: 10s</option>
                <option value={5}>Idle Alert: 5s (Fast Demo)</option>
              </select>
            </div>
          </div>
        </div>

        {/* RIGHT RAIL (YouTube Next-Up Style): Live People in Frame + Independent Timers */}
        <div className="space-y-4">
          {/* Card 1: People Detected in Camera Right Now */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  People Detected ({tracks.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Assign each detected person to start their timer
                </p>
              </div>
              <UserCheck className="h-4 w-4 text-sky-600" />
            </div>

            <div className="mt-3 max-h-72 space-y-2.5 overflow-y-auto pr-1">
              {tracks.length === 0 ? (
                <div className="rounded-lg bg-slate-50 p-4 text-center text-xs text-slate-500">
                  Press <strong>Start Tracking</strong> to detect people in the video or webcam.
                </div>
              ) : (
                tracks.map((track) => (
                  <div
                    key={track.trackId}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{track.trackId}</span>
                      <StatusBadge status={track.identityStatus} />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-slate-700">
                      <span className="font-semibold text-sky-700">{track.activity}</span>
                      <span className="text-[11px] text-slate-500">
                        {(track.confidence * 100).toFixed(0)}% conf
                      </span>
                    </div>
                    {track.workerLabel && (
                      <div className="mt-1 font-semibold text-emerald-700">
                        {track.workerLabel}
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
                        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="">Pick employee...</option>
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
                        className="shrink-0 rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
                      >
                        Verify &amp; Start
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Card 2: Independent Employee Timers & Live Activity */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Live Employee Timers ({workers.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Server-authoritative active time per person
                </p>
              </div>
              <Link to="/reports" className="text-xs font-medium text-sky-600 hover:underline">
                Reports
              </Link>
            </div>

            <div className="mt-3 max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
              {workers.map((w) => {
                const liveTrack = trackByWorkerId.get(w.id);
                const tState = w.activeTimer?.status ?? 'NOT_STARTED';
                const checkedIn = (w.attendanceRecords?.length ?? 0) > 0;
                return (
                  <div
                    key={w.id}
                    className={`rounded-lg border p-3 text-xs ${
                      tState === 'ACTIVE'
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : tState === 'IDLE_PENDING'
                          ? 'border-amber-300 bg-amber-50/50'
                          : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          to={`/workers/${w.id}`}
                          className="text-sm font-bold text-slate-900 hover:text-sky-700 hover:underline"
                        >
                          {w.name}
                        </Link>
                        <div className="font-mono text-[11px] text-slate-500">
                          {w.employeeCode}
                          {liveTrack ? ` • ${liveTrack.trackId}` : ''}
                        </div>
                      </div>
                      <StatusBadge status={tState} />
                    </div>

                    <div className="mt-2 flex items-baseline justify-between">
                      <div className="text-lg text-slate-900">
                        <LiveTimerDisplay
                          totals={w.activeTimer?.totals}
                          isActive={tState === 'ACTIVE'}
                        />
                      </div>
                      <div className="text-[11px] font-medium text-slate-600">
                        {liveTrack ? liveTrack.activity : checkedIn ? 'Checked in' : 'Not checked in'}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2">
                      <div className="flex flex-wrap gap-1">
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
                              className="rounded bg-sky-600 px-2 py-0.5 font-medium text-white hover:bg-sky-700"
                            >
                              Break
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                timerAction.mutate({ path: 'stop', workerId: w.id })
                              }
                              className="rounded bg-slate-700 px-2 py-0.5 font-medium text-white hover:bg-slate-800"
                            >
                              Stop
                            </button>
                          </>
                        )}
                        {(tState === 'ON_BREAK' ||
                          tState === 'PAUSED_INACTIVE' ||
                          tState === 'IDLE_PENDING') && (
                          <button
                            type="button"
                            onClick={() =>
                              timerAction.mutate({ path: 'resume', workerId: w.id })
                            }
                            className="rounded bg-emerald-600 px-2 py-0.5 font-medium text-white hover:bg-emerald-700"
                          >
                            Resume
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span>B:{formatDuration(w.activeTimer?.totals.breakSeconds ?? 0)}</span>
                        <Link
                          to={`/workers/${w.id}`}
                          className="font-semibold text-sky-600 hover:underline"
                        >
                          Report
                        </Link>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
