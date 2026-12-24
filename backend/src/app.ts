import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { alertsRouter } from './modules/alerts/alerts.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { camerasRouter } from './modules/cameras/cameras.routes.js';
import { factoriesRouter } from './modules/factories/factories.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { rolesRouter } from './modules/roles/roles.routes.js';
import { systemRouter } from './modules/system/system.routes.js';
import { timersRouter } from './modules/timers/timer.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { workersRouter } from './modules/workers/workers.routes.js';

export function createApp() {
  const app = express();

  const allowedOrigins = env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(requestContext);

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'backend',
      environment: env.APP_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'backend',
      version: 'v1',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/roles', rolesRouter);
  app.use('/api/v1/audit', auditRouter);
  app.use('/api/v1/factories', factoriesRouter);
  app.use('/api/v1/workers', workersRouter);
  app.use('/api/v1/attendance', attendanceRouter);
  app.use('/api/v1/timers', timersRouter);
  app.use('/api/v1/cameras', camerasRouter);
  app.use('/api/v1/alerts', alertsRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/ai', aiRouter);
  app.use('/api/v1/system', systemRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
