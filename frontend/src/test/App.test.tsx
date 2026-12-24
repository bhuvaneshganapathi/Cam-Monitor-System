import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { formatDuration } from '../services/api';
import { useAuthStore } from '../store/authStore';

describe('Frontend routing, role isolation, timers, and reports UI', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    window.history.pushState({}, '', '/');
  });

  it('redirects unauthenticated visitors to the login screen', async () => {
    render(<App />);
    expect(await screen.findByText('Factory Workforce Monitor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('hides admin, live-camera, and factory reports navigation from WORKER users and renders individual CSV/PDF actions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: {} }),
      })
    );

    useAuthStore.getState().setSession({
      user: {
        userId: 'u-w1',
        email: 'worker1@local.demo',
        fullName: 'Aarav Sharma',
        roles: ['WORKER'],
        permissions: ['self:read', 'self:dispute'],
        factoryIds: ['fac-1'],
        departmentIds: ['dept-1'],
        workerId: 'w-1',
        isSuperAdmin: false,
      },
      accessToken: 'test-token',
      refreshToken: 'test-refresh',
    });
    window.history.pushState({}, '', '/workers/w-1');

    render(<App />);
    expect(await screen.findByText('My Work & Timer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print / Save PDF' })).toBeInTheDocument();
    expect(screen.queryByText('Live Camera')).not.toBeInTheDocument();
    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
    expect(screen.queryByText('Reports')).not.toBeInTheDocument();
  });

  it('renders LiveTimerDisplay from closedActiveSeconds and open interval cleanly', () => {
    const fiveSecondsAgo = new Date(Date.now() - 5000).toISOString();
    render(
      <LiveTimerDisplay
        isActive
        totals={{
          activeSeconds: 65,
          closedActiveSeconds: 60,
          breakSeconds: 0,
          pausedInactiveSeconds: 0,
          openIntervalStartedAt: fiveSecondsAgo,
          openIntervalType: 'ACTIVE',
        }}
      />
    );
    expect(screen.getByText(/00:01:0[56]/)).toBeInTheDocument();
  });

  it('formats durations cleanly as HH:MM:SS', () => {
    expect(formatDuration(0)).toBe('00:00:00');
    expect(formatDuration(10800)).toBe('03:00:00');
    expect(formatDuration(3665)).toBe('01:01:05');
  });
});
