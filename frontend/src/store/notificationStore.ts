import { create } from 'zustand';

export type ToastSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface LiveToast {
  id: string;
  dedupeKey: string;
  alertId?: string;
  workerId?: string | null;
  alertType: string;
  severity: ToastSeverity;
  title: string;
  message: string;
  createdAt: string;
}

interface NotificationState {
  toasts: LiveToast[];
  seenKeys: Record<string, boolean>;
  soundEnabled: boolean;
  pushToast: (toast: Omit<LiveToast, 'id'>) => void;
  dismissToast: (id: string) => void;
  clearAll: () => void;
  toggleSound: () => void;
}

export function playAlertChime(severity: ToastSeverity) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = severity === 'CRITICAL' ? 880 : severity === 'WARNING' ? 660 : 520;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // Ignore audio errors in headless/restricted browsers
  }
}

export const useNotificationStore = create<NotificationState>((set, get) => ({
  toasts: [],
  seenKeys: {},
  soundEnabled: true,
  pushToast: (toast) => {
    const state = get();
    if (state.seenKeys[toast.dedupeKey]) {
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nextToast: LiveToast = { ...toast, id };

    if (state.soundEnabled) {
      playAlertChime(toast.severity);
    }

    set((s) => ({
      toasts: [nextToast, ...s.toasts].slice(0, 5),
      seenKeys: { ...s.seenKeys, [toast.dedupeKey]: true },
    }));
  },
  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    })),
  clearAll: () => set({ toasts: [] }),
  toggleSound: () => set((s) => ({ soundEnabled: !s.soundEnabled })),
}));
