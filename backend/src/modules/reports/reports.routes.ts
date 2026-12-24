import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  assertWorkerReadAccess,
  getAuthorizedFactoryFilter,
  requireAnyPermission,
  requirePermission,
} from '../../middleware/rbac.js';
import { computeIntervalTotals } from '../timers/timer.state-machine.js';

export const reportsRouter = Router();

const reportQuerySchema = z.object({
  factoryId: z.string().uuid().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const individualReportQuerySchema = z.object({
  period: z.enum(['daily', 'weekly', 'monthly']).default('daily'),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

export function escapeCsv(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function generateWorkReport(
  reqAuth: Express.Request['auth'],
  days: number,
  requestedFactoryId?: string
) {
  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const factoryScope = getAuthorizedFactoryFilter(reqAuth!, requestedFactoryId);

  const workers = await prisma.worker.findMany({
    where: {
      ...(factoryScope ? { factoryId: factoryScope } : {}),
      ...(reqAuth!.departmentIds.length > 0 && !reqAuth!.isSuperAdmin
        ? { departmentId: { in: reqAuth!.departmentIds } }
        : {}),
    },
    include: {
      department: { select: { name: true } },
      workSessions: {
        where: { startedAt: { gte: since } },
        include: { intervals: true },
      },
      alerts: {
        where: { createdAt: { gte: since } },
        select: { id: true, alertType: true, status: true },
      },
      attendanceRecords: {
        where: { checkInAt: { gte: since } },
        select: { id: true },
      },
    },
    orderBy: { employeeCode: 'asc' },
  });

  const rows = workers.map((worker) => {
    const allIntervals = worker.workSessions.flatMap((ws) => ws.intervals);
    const totals = computeIntervalTotals(allIntervals, now);
    return {
      workerId: worker.id,
      employeeCode: worker.employeeCode,
      workerName: worker.name,
      department: worker.department.name,
      attendanceCount: worker.attendanceRecords.length,
      sessionCount: worker.workSessions.length,
      activeSeconds: totals.activeSeconds,
      breakSeconds: totals.breakSeconds,
      pausedInactiveSeconds: totals.pausedInactiveSeconds,
      alertCount: worker.alerts.length,
    };
  });

  return {
    periodDays: days,
    generatedAt: now.toISOString(),
    rows,
  };
}

function sendReportResponse(
  res: Response,
  report: Awaited<ReturnType<typeof generateWorkReport>>,
  format: 'json' | 'csv',
  filename: string
) {
  if (format === 'csv') {
    const header = [
      'Employee Code',
      'Worker Name',
      'Department',
      'Attendance Records',
      'Work Sessions',
      'Active Seconds',
      'Break Seconds',
      'Paused Inactive Seconds',
      'Alerts',
    ].join(',');
    const lines = report.rows.map((r) =>
      [
        escapeCsv(r.employeeCode),
        escapeCsv(r.workerName),
        escapeCsv(r.department),
        r.attendanceCount,
        r.sessionCount,
        r.activeSeconds,
        r.breakSeconds,
        r.pausedInactiveSeconds,
        r.alertCount,
      ].join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send([header, ...lines].join('\n'));
    return;
  }

  res.json({ data: report });
}

reportsRouter.get('/daily', requireAuth, requirePermission('reports:read'), async (req, res) => {
  const query = reportQuerySchema.parse(req.query);
  const report = await generateWorkReport(req.auth, 1, query.factoryId);
  sendReportResponse(res, report, query.format, 'workforce-report-daily.csv');
});

reportsRouter.get('/weekly', requireAuth, requirePermission('reports:read'), async (req, res) => {
  const query = reportQuerySchema.parse(req.query);
  const report = await generateWorkReport(req.auth, 7, query.factoryId);
  sendReportResponse(res, report, query.format, 'workforce-report-weekly.csv');
});

reportsRouter.get('/monthly', requireAuth, requirePermission('reports:read'), async (req, res) => {
  const query = reportQuerySchema.parse(req.query);
  const report = await generateWorkReport(req.auth, 30, query.factoryId);
  sendReportResponse(res, report, query.format, 'workforce-report-monthly.csv');
});

reportsRouter.get(
  '/workers/:workerId',
  requireAuth,
  requireAnyPermission('reports:read', 'self:read'),
  async (req, res) => {
    const workerId = String(req.params.workerId);
    const query = individualReportQuerySchema.parse(req.query);

    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
      include: {
        department: { select: { id: true, name: true } },
        workstation: { select: { id: true, name: true, code: true } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true } },
      },
    });
    if (!worker) {
      throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    }
    assertWorkerReadAccess(req.auth!, worker);

    const now = new Date();
    const days = query.period === 'monthly' ? 30 : query.period === 'weekly' ? 7 : 1;
    const toDate = query.to ? new Date(query.to) : now;
    const fromDate = query.from
      ? new Date(query.from)
      : new Date(toDate.getTime() - days * 24 * 60 * 60 * 1000);

    const [sessions, attendance, activityEvents, alerts] = await Promise.all([
      prisma.workSession.findMany({
        where: {
          workerId: worker.id,
          startedAt: { gte: fromDate, lte: toDate },
        },
        include: { intervals: { orderBy: { startedAt: 'asc' } } },
        orderBy: { startedAt: 'desc' },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          workerId: worker.id,
          checkInAt: { gte: fromDate, lte: toDate },
        },
        include: { shift: { select: { name: true } } },
        orderBy: { checkInAt: 'desc' },
      }),
      prisma.activityEvent.findMany({
        where: {
          workerId: worker.id,
          observedAt: { gte: fromDate, lte: toDate },
        },
        orderBy: { observedAt: 'desc' },
        take: 250,
      }),
      prisma.alert.findMany({
        where: {
          workerId: worker.id,
          createdAt: { gte: fromDate, lte: toDate },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const allIntervals = sessions.flatMap((s) => s.intervals);
    const totals = computeIntervalTotals(allIntervals, now);

    const activityBreakdown: Record<string, number> = {};
    for (const ev of activityEvents) {
      activityBreakdown[ev.eventType] = (activityBreakdown[ev.eventType] ?? 0) + 1;
    }

    const formattedIntervals = allIntervals.map((iv) => {
      const end = iv.endedAt ?? now;
      const durationSeconds = Math.max(
        0,
        Math.floor((end.getTime() - iv.startedAt.getTime()) / 1000)
      );
      return {
        id: iv.id,
        workSessionId: iv.workSessionId,
        intervalType: iv.intervalType,
        startedAt: iv.startedAt.toISOString(),
        endedAt: iv.endedAt ? iv.endedAt.toISOString() : null,
        durationSeconds,
      };
    });

    const payload = {
      generatedAt: now.toISOString(),
      period: {
        type: query.period,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
      },
      worker: {
        id: worker.id,
        employeeCode: worker.employeeCode,
        name: worker.name,
        status: worker.status,
        department: worker.department.name,
        workstation: worker.workstation?.name ?? null,
        shift: worker.shift?.name ?? null,
      },
      summary: {
        attendanceCount: attendance.length,
        sessionCount: sessions.length,
        activeSeconds: totals.activeSeconds,
        breakSeconds: totals.breakSeconds,
        pausedInactiveSeconds: totals.pausedInactiveSeconds,
        alertCount: alerts.length,
        activityBreakdown,
      },
      intervals: formattedIntervals,
      attendance,
      activityEvents,
      alerts,
    };

    if (query.format === 'csv') {
      const lines: string[] = [];
      lines.push(
        [
          'Employee Code',
          'Worker Name',
          'Department',
          'Workstation',
          'Shift',
          'Period',
          'From',
          'To',
          'Attendance Count',
          'Sessions',
          'Active Seconds',
          'Break Seconds',
          'Paused Seconds',
          'Alerts',
        ].join(',')
      );
      lines.push(
        [
          escapeCsv(payload.worker.employeeCode),
          escapeCsv(payload.worker.name),
          escapeCsv(payload.worker.department),
          escapeCsv(payload.worker.workstation),
          escapeCsv(payload.worker.shift),
          escapeCsv(query.period),
          escapeCsv(payload.period.from),
          escapeCsv(payload.period.to),
          payload.summary.attendanceCount,
          payload.summary.sessionCount,
          payload.summary.activeSeconds,
          payload.summary.breakSeconds,
          payload.summary.pausedInactiveSeconds,
          payload.summary.alertCount,
        ].join(',')
      );
      lines.push('');
      lines.push(
        ['Record Type', 'Timestamp Start', 'Timestamp End', 'Category / Status', 'Duration Seconds', 'Details'].join(',')
      );
      for (const iv of formattedIntervals) {
        lines.push(
          [
            'WORK_INTERVAL',
            escapeCsv(iv.startedAt),
            escapeCsv(iv.endedAt ?? 'OPEN'),
            escapeCsv(iv.intervalType),
            iv.durationSeconds,
            escapeCsv(iv.workSessionId),
          ].join(',')
        );
      }
      for (const att of attendance) {
        lines.push(
          [
            'ATTENDANCE',
            escapeCsv(att.checkInAt.toISOString()),
            escapeCsv(att.checkOutAt ? att.checkOutAt.toISOString() : 'OPEN'),
            escapeCsv(att.status),
            '',
            escapeCsv(att.shift?.name ?? ''),
          ].join(',')
        );
      }
      for (const [actType, count] of Object.entries(activityBreakdown)) {
        lines.push(
          [
            'ACTIVITY_SUMMARY',
            escapeCsv(payload.period.from),
            escapeCsv(payload.period.to),
            escapeCsv(actType),
            count,
            'Observed AI activity signals',
          ].join(',')
        );
      }

      const safeCode = worker.employeeCode.replace(/[^A-Za-z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeCode}-report-${query.period}.csv"`
      );
      res.send(lines.join('\n'));
      return;
    }

    res.json({ data: payload });
  }
);
