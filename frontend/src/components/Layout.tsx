import {
  Activity,
  AlertTriangle,
  BarChart3,
  Camera,
  LayoutDashboard,
  LogOut,
  Settings,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useRealtimeSocket } from '../sockets/useRealtimeSocket';
import { useAuthStore } from '../store/authStore';

export function Layout() {
  const { user, refreshToken, clearSession } = useAuthStore();
  const navigate = useNavigate();
  const { connected, lastUpdateAt } = useRealtimeSocket();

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
    { to: '/alerts', label: 'Alerts', icon: AlertTriangle, show: canViewAlerts },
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
                  `flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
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
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
          <div className="text-xs text-slate-500">
            Operational Decision Support &bull; Low movement is never treated as proof of inactivity
          </div>
          <div className="flex items-center gap-3 text-xs">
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
    </div>
  );
}
