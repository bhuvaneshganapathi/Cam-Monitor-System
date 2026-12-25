import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { SOCKET_URL } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { useNotificationStore } from '../store/notificationStore';

export function useRealtimeSocket() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const pushToast = useNotificationStore((s) => s.pushToast);
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [lastUpdateAt, setLastUpdateAt] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) {
      return;
    }

    const socket = io(SOCKET_URL, {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });

    const markUpdated = (keys: string[][]) => {
      setLastUpdateAt(new Date().toISOString());
      for (const key of keys) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    };

    socket.on('connect', () => {
      setConnected(true);
      setLastUpdateAt(new Date().toISOString());
    });
    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('worker:timer_updated', () =>
      markUpdated([['workers'], ['worker-detail'], ['system-metrics']])
    );
    socket.on('worker:status_updated', () =>
      markUpdated([['workers'], ['cameras'], ['worker-detail']])
    );
    socket.on('worker:activity_detected', () => markUpdated([['worker-detail'], ['workers']]));

    socket.on('worker:inactivity_warning', (payload: any) => {
      markUpdated([['workers'], ['alerts'], ['worker-detail']]);
      pushToast({
        dedupeKey: `warn:${payload?.sessionId ?? ''}:${payload?.timestamp ?? Date.now()}`,
        workerId: payload?.workerId ?? null,
        alertType: 'POSSIBLE_INACTIVITY',
        severity: 'WARNING',
        title: 'Possible Inactivity Warning',
        message: payload?.reason || 'Low movement observed. Supervisor review requested.',
        createdAt: payload?.timestamp || new Date().toISOString(),
      });
    });

    socket.on('worker:timer_paused', (payload: any) => {
      markUpdated([['workers'], ['alerts'], ['worker-detail']]);
      pushToast({
        dedupeKey: `paused:${payload?.sessionId ?? ''}:${payload?.timestamp ?? Date.now()}`,
        workerId: payload?.workerId ?? null,
        alertType: 'TIMER_PAUSED',
        severity: 'WARNING',
        title: 'Worker Timer Paused',
        message: payload?.reason || 'Timer paused under validated policy.',
        createdAt: payload?.timestamp || new Date().toISOString(),
      });
    });

    socket.on('worker:timer_resumed', (payload: any) => {
      markUpdated([['workers'], ['alerts'], ['worker-detail']]);
      pushToast({
        dedupeKey: `resumed:${payload?.sessionId ?? ''}:${payload?.timestamp ?? Date.now()}`,
        workerId: payload?.workerId ?? null,
        alertType: 'TIMER_RESUMED',
        severity: 'INFO',
        title: 'Worker Timer Resumed',
        message: payload?.reason || 'Active work resumed.',
        createdAt: payload?.timestamp || new Date().toISOString(),
      });
    });

    socket.on('camera:online', (payload: any) => {
      markUpdated([['cameras'], ['system-metrics']]);
      pushToast({
        dedupeKey: `cam-on:${payload?.cameraId ?? ''}:${payload?.timestamp ?? Date.now()}`,
        alertType: 'CAMERA_ONLINE',
        severity: 'INFO',
        title: `Camera Online (${payload?.code ?? 'Camera'})`,
        message: 'Video stream connected and active.',
        createdAt: payload?.timestamp || new Date().toISOString(),
      });
    });

    socket.on('camera:offline', (payload: any) => {
      markUpdated([['cameras'], ['alerts'], ['system-metrics']]);
      pushToast({
        dedupeKey: `cam-off:${payload?.cameraId ?? ''}:${payload?.timestamp ?? Date.now()}`,
        alertType: 'CAMERA_OFFLINE',
        severity: 'CRITICAL',
        title: `Camera Offline (${payload?.code ?? 'Camera'})`,
        message:
          payload?.reason ||
          'Camera disconnected. Worker timers remain preserved (no auto-pause).',
        createdAt: payload?.timestamp || new Date().toISOString(),
      });
    });

    socket.on('alert:created', (alert: any) => {
      markUpdated([['alerts'], ['system-metrics']]);
      if (alert?.id) {
        pushToast({
          dedupeKey: `alert:${alert.id}`,
          alertId: alert.id,
          workerId: alert.workerId ?? null,
          alertType: alert.alertType ?? 'ALERT',
          severity: alert.severity === 'CRITICAL' ? 'CRITICAL' : alert.severity === 'INFO' ? 'INFO' : 'WARNING',
          title: alert.title ?? 'New Operational Alert',
          message: alert.message ?? '',
          createdAt: alert.createdAt ?? new Date().toISOString(),
        });
      }
    });

    socket.on('alert:acknowledged', () => markUpdated([['alerts'], ['system-metrics']]));

    return () => {
      socket.disconnect();
    };
  }, [accessToken, pushToast, queryClient]);

  return { connected: Boolean(accessToken) && connected, lastUpdateAt };
}
