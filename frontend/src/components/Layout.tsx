import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Camera,
  LayoutDashboard,
  LogOut,
  Settings,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useRealtimeSocket } from '../sockets/useRealtimeSocket';
import { useAuthStore } from '../store/authStore';
import { useNotificationStore } from '../store/notificationStore';
import type { AlertRecord } from '../types/domain';
import { AlertToaster } from './AlertToaster';
import { StatusBadge } from './StatusBadge';

export function Layout() {
  const { user, refreshToken, clearSession } = useAuthStore();
  const { soundEnabled, toggleSound, pushToast } = useNotificationStore();
  const navigate = useNavigate();
  const { connected, lastUpdateAt } = useRealtimeSocket();
  const [bellOpen, setBellOpen] = useState(false);
  const initialAlertsLoaded = useRef(false);

  const isWorkerOnly =
    Boolean(user) && user!.roles.length === 1 && user!.roles[0] === 'WORKER';
  const canViewReports = Boolean(
    user?.isSuperAdmin || user?.permissions.includes('reports:read')
  );
  const canManageCameras = Boolean(
    user?.isSuperAdmin ||
      user?.permissions.includes('cameras:manage') ||
      user?.permissions.includes('tracks:verify')
  );
  const canViewAlerts = Boolean(
    user?.isSuperAdmin || user?.permissions.includes('alerts:read')
  );
  const canAdmin = Boolean(
    user?.isSuperAdmin ||
      user?.permissions.includes('users:manage') ||
      user?.permissions.includes('factories:manage')
  );

  const { data: openAlerts = [] } = useQuery<AlertRecord[]>({
    queryKey: ['alerts', 'OPEN'],
    queryFn: async () => (await api.get('/alerts?status=OPEN&limit=20')).data.data,
    enabled: canViewAlerts,
    refetchInterval: 4000,
  });

  // Polling fallback: pop up newly created OPEN alerts even if WebSocket missed an event
  useEffect(() => {
    if (!canViewAlerts || openAlerts.length === 0) {
      if (canViewAlerts) initialAlertsLoaded.current = true;
      return;
    }
    if (!initialAlertsLoaded.current) {
      initialAlertsLoaded.current = true;
      // Pop up the latest open alert on initial load if any exist, so operator sees active queue immediately
      const latest = openAlerts[0];
      pushToast({
        dedupeKey: `alert:${latest.id}`,
        alertId: latest.id,
        workerId: latest.workerId,
        alertType: latest.alertType,
        severity: latest.severity,
        title: latest.title,
        message: latest.message,
        createdAt: latest.createdAt,
      });
      return;
    }
    for (const alert of openAlerts.slice(0, 3)) {
      pushToast({
        dedupeKey: `alert:${alert.id}`,
        alertId: alert.id,
        workerId: alert.workerId,
        alertType: alert.alertType,
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        createdAt: alert.createdAt,
      });
    }
  }, [canViewAlerts, openAlerts, pushToast]);

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout', { refreshToken: refreshToken ?? undefined });
    } catch {
      // Clear local session regardless
    }
    clearSession();
    navigate('/login');
  };

  const navItems = [
    { to: '/', label: 'Operations', icon: LayoutDashboard, show: !isWorkerOnly },
    {
      to: user?.workerId ? `/workers/${user.workerId}` : '/',
      label: 'My Work & Timer',
      icon: Activity,
      show: isWorkerOnly,
    },
    { to: '/live-camera', label: 'Live Camera', icon: Camera, show: canManageCameras },
    { to: '/workers', label: 'Workers', icon: Users, show: !isWorkerOnly },
    {
      to: '/alerts',
      label: 'Alerts',
      icon: AlertTriangle,
      show: canViewAlerts,
      badge: openAlerts.length,
    },
    { to: '/reports', label: 'Reports', icon: BarChart3, show: canViewReports },
    { to: '/admin', label: 'Administration', icon: Settings, show: canAdmin },
  ].filter((item) => item.show);

  return (
    <div className="flex min-h-screen bg-slate-100 text-slate-900">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-900 text-slate-100">
        <div className="border-b border-slate-800 px-5 py-4">
          <h1 className="text-sm font-semibold tracking-wide text-white">
            WORKFORCE MONITOR
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Activity &amp; Work-Time Intelligence
          </p>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </span>
                {'badge' in item && typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 text-xs">
          <div className="font-medium text-slate-200">{user?.fullName}</div>
          <div className="text-slate-400">{user?.roles.join(', ')}</div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
          <div className="text-xs text-slate-500">
            Operational Decision Support &bull; Low movement is never treated as proof of inactivity
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={toggleSound}
              title={soundEnabled ? 'Mute alert sound' : 'Enable alert sound'}
              aria-label={soundEnabled ? 'Mute alert sound' : 'Enable alert sound'}
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            {canViewAlerts && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setBellOpen((v) => !v)}
                  aria-label="Toggle live alerts popover"
                  className="relative inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Bell className="h-4 w-4" />
                  <span>{openAlerts.length}</span>
                </button>

                {bellOpen && (
                  <div className="absolute right-0 z-40 mt-2 w-80 rounded-lg border border-slate-200 bg-white p-3 shadow-xl">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Open Alerts ({openAlerts.length})
                      </span>
                      <Link
                        to="/alerts"
                        onClick={() => setBellOpen(false)}
                        className="text-xs font-medium text-sky-600 hover:underline"
                      >
                        View all
                      </Link>
                    </div>
                    <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">
                      {openAlerts.length === 0 ? (
                        <div className="py-4 text-center text-xs text-slate-500">
                          No open alerts.
                        </div>
                      ) : (
                        openAlerts.slice(0, 6).map((a) => (
                          <Link
                            key={a.id}
                            to="/alerts"
                            onClick={() => setBellOpen(false)}
                            className="block rounded border border-slate-100 p-2 hover:bg-slate-50"
                          >
                            <div className="flex items-center justify-between">
                              <StatusBadge status={a.alertType} />
                              <span className="text-[10px] text-slate-400">
                                {new Date(a.createdAt).toLocaleTimeString()}
                              </span>
                            </div>
                            <div className="mt-1 text-xs font-medium text-slate-800">{a.title}</div>
                          </Link>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                connected
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {connected ? (
                <>
                  <Wifi className="h-3.5 w-3.5" /> Live Socket Connected
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" /> Socket Disconnected (Stale Check)
                </>
              )}
            </span>
            <span className="text-slate-400">
              Last sync: {lastUpdateAt ? new Date(lastUpdateAt).toLocaleTimeString() : 'polling'}
            </span>
          </div>
        </header>

        {user?.mustChangePassword && (
          <div className="border-b border-amber-300 bg-amber-50 px-6 py-2 text-xs text-amber-900">
            Local demo credentials active: change your password in Administration before shared or
            production use.
          </div>
        )}

        <main className="flex-1 p-6">
          <Outlet />
        </main>
      </div>

      <AlertToaster />
    </div>
  );
}
