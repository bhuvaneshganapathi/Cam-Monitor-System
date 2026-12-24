import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { SOCKET_URL } from '../services/api';
import { useAuthStore } from '../store/authStore';

export function useRealtimeSocket() {
  const accessToken = useAuthStore((s) => s.accessToken);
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

    socket.on('worker:timer_updated', () => markUpdated([['workers'], ['worker-detail'], ['system-metrics']]));
    socket.on('worker:status_updated', () => markUpdated([['workers'], ['cameras'], ['worker-detail']]));
    socket.on('worker:activity_detected', () => markUpdated([['worker-detail'], ['workers']]));
    socket.on('worker:inactivity_warning', () => markUpdated([['workers'], ['alerts'], ['worker-detail']]));
    socket.on('worker:timer_paused', () => markUpdated([['workers'], ['alerts'], ['worker-detail']]));
    socket.on('worker:timer_resumed', () => markUpdated([['workers'], ['alerts'], ['worker-detail']]));
    socket.on('camera:online', () => markUpdated([['cameras'], ['system-metrics']]));
    socket.on('camera:offline', () => markUpdated([['cameras'], ['alerts'], ['system-metrics']]));
    socket.on('alert:created', () => markUpdated([['alerts'], ['system-metrics']]));
    socket.on('alert:acknowledged', () => markUpdated([['alerts'], ['system-metrics']]));

    return () => {
      socket.disconnect();
    };
  }, [accessToken, queryClient]);

  return { connected: Boolean(accessToken) && connected, lastUpdateAt };
}
