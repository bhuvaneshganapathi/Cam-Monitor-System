import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuthStore } from '../store/authStore';

export function LoginPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.post('/auth/login', {
        email,
        password,
        ...(needsMfa && mfaCode ? { mfaCode } : {}),
      });
      setSession({
        user: res.data.user,
        accessToken: res.data.accessToken,
        refreshToken: res.data.refreshToken,
      });
      if (res.data.user.roles.length === 1 && res.data.user.roles[0] === 'WORKER' && res.data.user.workerId) {
        navigate(`/workers/${res.data.user.workerId}`);
      } else if (
        res.data.user.isSuperAdmin ||
        res.data.user.permissions?.includes('cameras:manage') ||
        res.data.user.permissions?.includes('tracks:verify')
      ) {
        navigate('/live-camera');
      } else {
        navigate('/');
      }
    } catch (err: any) {
      const code = err?.response?.data?.error?.code;
      if (code === 'MFA_REQUIRED') {
        setNeedsMfa(true);
        setError('Enter your MFA verification code to continue.');
      } else {
        setError(err?.response?.data?.error?.message || 'Unable to sign in. Check credentials.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-white p-8 shadow-xl">
        <div className="mb-6">
          <h1 className="text-xl font-bold text-slate-900">Factory Workforce Monitor</h1>
          <p className="mt-1 text-sm text-slate-500">
            Sign in with your assigned operational account
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-slate-700">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="supervisor@local.demo"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
            />
          </div>

          {needsMfa && (
            <div>
              <label htmlFor="login-mfa" className="block text-sm font-medium text-slate-700">
                MFA Code
              </label>
              <input
                id="login-mfa"
                type="text"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="mt-6 rounded-md bg-slate-50 p-3 text-xs text-slate-600">
          <div className="font-semibold text-slate-700">Local Demo Roles (seeded locally):</div>
          <div className="mt-1 space-y-0.5 font-mono text-[11px]">
            <div>superadmin@local.demo</div>
            <div>supervisor@local.demo</div>
            <div>operator@local.demo</div>
            <div>worker1@local.demo</div>
          </div>
        </div>
      </div>
    </div>
  );
}
