import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../services/api';

export function AdminPage() {
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: users = [] } = useQuery<any[]>({
    queryKey: ['admin-users'],
    queryFn: async () => (await api.get('/users')).data.data,
  });

  const { data: factories = [] } = useQuery<any[]>({
    queryKey: ['factories'],
    queryFn: async () => (await api.get('/factories')).data.data,
  });

  const { data: auditLogs = [] } = useQuery<any[]>({
    queryKey: ['audit-logs'],
    queryFn: async () => (await api.get('/audit?limit=40')).data.data,
  });

  const toggleAutoPause = useMutation({
    mutationFn: async (policy: any) =>
      api.patch(`/factories/policies/${policy.id}`, {
        autoPauseOnValidatedIdle: !policy.autoPauseOnValidatedIdle,
      }),
    onSuccess: () => {
      setFeedback('Activity policy updated and audited.');
      queryClient.invalidateQueries({ queryKey: ['factories'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: async () =>
      api.post('/auth/change-password', { currentPassword, newPassword }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setFeedback('Password updated cleanly.');
    },
    onError: (err: any) => setFeedback(err?.response?.data?.error?.message || 'Password change failed'),
  });

  const policies = factories.flatMap((f: any) => f.activityPolicies ?? []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Administration &amp; Audit</h2>
        <p className="text-sm text-slate-500">
          Users, activity policies, and immutable audit history
        </p>
      </div>

      {feedback && (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Activity Policies</h3>
          <div className="mt-3 space-y-3 text-sm">
            {policies.map((p: any) => (
              <div key={p.id} className="rounded border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <div className="font-medium text-slate-900">{p.name}</div>
                  <button
                    type="button"
                    onClick={() => toggleAutoPause.mutate(p)}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      p.autoPauseOnValidatedIdle
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    Auto-Pause: {p.autoPauseOnValidatedIdle ? 'ENABLED' : 'REVIEW ONLY'}
                  </button>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Window: {p.samplingWindowSeconds}s &bull; Candidate: {p.stationaryCandidateSec}s
                  &bull; Warning: {p.warningPeriodSeconds}s &bull; Validation:{' '}
                  {p.inactivityValidationSec}s
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Change My Password</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              passwordMutation.mutate();
            }}
            className="mt-3 space-y-3"
          >
            <input
              type="password"
              required
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={10}
              placeholder="New strong password (min 10 chars, upper/lower/digit)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
            >
              Update Password
            </button>
          </form>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Users ({users.length})</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Roles</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u: any) => (
                <tr key={u.id}>
                  <td className="px-3 py-2 font-medium">{u.fullName}</td>
                  <td className="px-3 py-2 font-mono">{u.email}</td>
                  <td className="px-3 py-2">
                    {u.userRoles?.map((ur: any) => ur.role?.name).join(', ')}
                  </td>
                  <td className="px-3 py-2">{u.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Recent Audit Log</h3>
        <div className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">
          {auditLogs.map((log: any) => (
            <div key={log.id} className="flex items-center justify-between rounded bg-slate-50 p-2.5">
              <div>
                <span className="font-semibold text-slate-800">{log.action}</span>{' '}
                <span className="text-slate-500">
                  ({log.entityType}) by {log.actor?.email ?? 'system'}
                </span>
                {log.reason && <div className="text-slate-600">Reason: {log.reason}</div>}
              </div>
              <span className="font-mono text-slate-400">
                {new Date(log.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
