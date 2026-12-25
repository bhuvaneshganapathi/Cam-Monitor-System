import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
    refetchInterval: 3000,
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
        `Uploaded demo video "${res.data.originalName}" (${res.data.durationSeconds}s, ${res.data.width}x${res.data.height}). Click Start Stream to track.`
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
          ? `Tracking uploaded demo video (${activeVideoFilename}).`
          : 'Live webcam tracking pipeline started.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.detail || err?.message || 'Unable to start AI pipeline'),
  });

  const stopMutation = useMutation({
    mutationFn: async () => (await aiApi.post('/camera/stop')).data,
    onSuccess: () => {
      setError(null);
      setFeedback('Stream stopped. Worker timers remain preserved.');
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
        throw new Error('Select a registered camera and worker before verifying');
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
            reason: `Verified on stream (${trackId})`,
          });
        } else if (
          tState === 'PAUSED_INACTIVE' ||
          tState === 'ON_BREAK' ||
          tState === 'IDLE_PENDING'
        ) {
          await api.post('/timers/resume', {
            workerId: worker.id,
            reason: `Resumed on track verification (${trackId})`,
          });
        }
      }
    },
    onSuccess: (_data, vars) => {
      setError(null);
      setFeedback(
        vars.autoStartTimer
          ? 'Track verified and worker timer started.'
          : 'Track-to-worker association verified and audited.'
      );
      queryClient.invalidateQueries({ queryKey: ['ai-status'] });
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: any) =>
      setError(err?.response?.data?.error?.message || err?.message || 'Verification failed'),
  });

  const expireTrackMutation = useMutation({
    mutationFn: async (trackId: string) => {
      if (!activeCamId || !aiStatus?.trackingSessionId) return;
      await api.post(`/cameras/${activeCamId}/expire-track`, {
        trackingSessionId: aiStatus.trackingSessionId,
        trackId,
        identityStatus: 'AMBIGUOUS',
        reason: 'Operator marked track ambiguous',
      });
    },
    onSuccess: () => {
      setFeedback('Track marked ambiguous; re-verification required.');
      queryClient.invalidateQueries({ queryKey: ['cameras'] });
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Multi-Person Live Tracking &amp; Activity Monitor
          </h2>
          <p className="text-sm text-slate-500">
            Track live webcam or uploaded working demo videos with YOLO11n + ByteTrack and independent timers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs">
            <button
              type="button"
              disabled={aiStatus?.running}
              onClick={() => setSourceType('video')}
              className={`rounded px-2.5 py-1 font-medium ${
                sourceType === 'video' ? 'bg-sky-600 text-white' : 'text-slate-700'
              }`}
            >
              Demo Video
            </button>
            <button
              type="button"
              disabled={aiStatus?.running}
              onClick={() => setSourceType('webcam')}
              className={`rounded px-2.5 py-1 font-medium ${
                sourceType === 'webcam' ? 'bg-sky-600 text-white' : 'text-slate-700'
              }`}
            >
              Live Webcam
            </button>
          </div>

          <select
            aria-label="Registered Camera"
            value={activeCamId}
            onChange={(e) => setSelectedCameraId(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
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
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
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
                className="max-w-xs rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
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
              <label className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                {uploading ? 'Uploading...' : 'Upload Video'}
                <input
                  type="file"
                  accept=".mp4,.mov,.avi,.mkv,.webm"
                  onChange={handleUploadVideo}
                  disabled={uploading || aiStatus?.running}
                  className="hidden"
                />
              </label>
              <label className="flex items-center gap-1 text-xs text-slate-600">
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
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ASSEMBLY">Zone: Assembly</option>
            <option value="MACHINE_OPERATION">Zone: Machine Operation</option>
            <option value="QUALITY_INSPECTION">Zone: Quality Inspection (Stationary)</option>
            <option value="">Zone: General / Uncontextualized</option>
          </select>

          <select
            aria-label="Inactivity Candidate Threshold"
            value={idleThresholdSec}
            onChange={(e) => setIdleThresholdSec(Number(e.target.value))}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            <option value={10}>Idle Alert: 10s (Baseline)</option>
            <option value={5}>Idle Alert: 5s (Fast Demo)</option>
          </select>

          <button
            type="button"
            onClick={() => startMutation.mutate()}
            disabled={startMutation.isPending || aiStatus?.running}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Start Stream
          </button>
          <button
            type="button"
            onClick={() => stopMutation.mutate()}
            disabled={stopMutation.isPending || !aiStatus?.running}
            className="rounded-md bg-rose-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
          >
            Stop
          </button>
        </div>
      </div>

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 shadow-sm lg:col-span-2">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
            <span>
              Source: {aiStatus?.sourceType ?? sourceType} ({aiStatus?.running ? 'LIVE' : 'IDLE'})
              &bull; FPS: {aiStatus?.measuredFps ?? 0} &bull; Inference:{' '}
              {aiStatus?.inferenceMs ?? 0} ms
            </span>
            <span>
              People detected: {tracks.length} &bull; Buffered events:{' '}
              {aiStatus?.bufferedEvents ?? 0}
            </span>
          </div>
          <img
            src={aiStatus?.running ? `${AI_ENGINE_URL}/stream` : `${AI_ENGINE_URL}/snapshot.jpg`}
            alt="Live camera detection stream"
            className="aspect-video w-full rounded bg-slate-900 object-contain"
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">
            Detected Temporary Tracks ({tracks.length})
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Map each visible track to a registered employee and start their independent timer.
          </p>

          <div className="mt-4 max-h-96 space-y-3 overflow-y-auto">
            {tracks.length === 0 ? (
              <div className="rounded-md bg-slate-50 p-4 text-center text-xs text-slate-500">
                No active person tracks detected yet. Click Start Stream above.
              </div>
            ) : (
              tracks.map((track) => (
                <div key={track.trackId} className="rounded-md border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">{track.trackId}</span>
                    <StatusBadge status={track.identityStatus} />
                  </div>
                  <div className="mt-1 text-slate-600">
                    Activity: <span className="font-semibold">{track.activity}</span> &bull; Conf:{' '}
                    {(track.confidence * 100).toFixed(0)}%
                  </div>
                  {track.workerLabel && (
                    <div className="mt-1 font-medium text-emerald-700">
                      Verified: {track.workerLabel}
                    </div>
                  )}

                  <div className="mt-2 space-y-2">
                    <select
                      aria-label={`Worker for ${track.trackId}`}
                      value={verifyWorkerByTrack[track.trackId] ?? track.workerId ?? ''}
                      onChange={(e) =>
                        setVerifyWorkerByTrack((prev) => ({
                          ...prev,
                          [track.trackId]: e.target.value,
                        }))
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                    >
                      <option value="">Select employee...</option>
                      {workers
                        .filter((w) => w.status === 'ACTIVE')
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.employeeCode} - {w.name}
                          </option>
                        ))}
                    </select>
                    <div className="flex flex-wrap gap-1.5">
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
                        className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700"
                      >
                        Verify &amp; Start Timer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const wid = verifyWorkerByTrack[track.trackId] ?? track.workerId;
                          if (wid) {
                            verifyTrackMutation.mutate({
                              trackId: track.trackId,
                              workerId: wid,
                              autoStartTimer: false,
                            });
                          }
                        }}
                        className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-700"
                      >
                        Verify Only
                      </button>
                      <button
                        type="button"
                        onClick={() => expireTrackMutation.mutate(track.trackId)}
                        className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
                      >
                        Flag
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-800">
            All Tracked Employees &amp; Independent Timers
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Live Track</th>
                <th className="px-4 py-3">Live Activity</th>
                <th className="px-4 py-3">Timer State</th>
                <th className="px-4 py-3">Active Time</th>
                <th className="px-4 py-3">Paused / Break</th>
                <th className="px-4 py-3">Individual Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {workers.map((w) => {
                const liveTrack = trackByWorkerId.get(w.id);
                const tState = w.activeTimer?.status ?? 'NOT_STARTED';
                return (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{w.name}</div>
                      <div className="font-mono text-xs text-slate-500">{w.employeeCode}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {liveTrack ? (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                          {liveTrack.trackId}
                        </span>
                      ) : (
                        <span className="text-slate-400">Not in frame</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      {liveTrack ? (
                        <span>
                          {liveTrack.activity} ({(liveTrack.confidence * 100).toFixed(0)}%)
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={tState} />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <LiveTimerDisplay
                        totals={w.activeTimer?.totals}
                        isActive={tState === 'ACTIVE'}
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      B: {formatDuration(w.activeTimer?.totals.breakSeconds ?? 0)} / P:{' '}
                      {formatDuration(w.activeTimer?.totals.pausedInactiveSeconds ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <Link
                        to={`/workers/${w.id}`}
                        className="font-medium text-sky-600 hover:underline"
                      >
                        View &amp; Download
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
