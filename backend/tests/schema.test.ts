import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Database migration integrity rules', () => {
  const migrationPath = path.resolve(
    __dirname,
    '../prisma/migrations/202612240001_init/migration.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('defines all core domain tables', () => {
    const requiredTables = [
      'factories',
      'departments',
      'workstations',
      'users',
      'roles',
      'permissions',
      'user_roles',
      'refresh_tokens',
      'workers',
      'worker_badges',
      'activity_policies',
      'shifts',
      'attendance_records',
      'cameras',
      'camera_zones',
      'tracking_sessions',
      'worker_camera_assignments',
      'activity_events',
      'work_sessions',
      'work_intervals',
      'timer_events',
      'inactivity_events',
      'alerts',
      'audit_logs',
      'notification_outbox',
    ];
    for (const table of requiredTables) {
      expect(sql).toContain(`CREATE TABLE "${table}"`);
    }
  });

  it('enforces partial unique indexes for open work sessions and open active intervals', () => {
    expect(sql).toContain('CREATE UNIQUE INDEX "uniq_open_work_session_per_worker"');
    expect(sql).toContain('CREATE UNIQUE INDEX "uniq_open_active_interval_per_session"');
    expect(sql).toContain('CREATE UNIQUE INDEX "uniq_active_badge_uid"');
  });

  it('enforces non-negative duration check constraints', () => {
    expect(sql).toContain('chk_work_intervals_non_negative_duration');
    expect(sql).toContain('chk_attendance_non_negative_duration');
  });
});
