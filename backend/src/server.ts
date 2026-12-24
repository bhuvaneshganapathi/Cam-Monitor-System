import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { recoverActiveTimersOnBoot } from './modules/timers/timer.service.js';
import { attachSocketServer } from './sockets/realtime.js';

export function startServer() {
  const app = createApp();
  const httpServer = http.createServer(app);

  const allowedOrigins = env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  attachSocketServer(io);

  httpServer.listen(env.API_PORT, env.API_HOST, () => {
    logger.info('backend_started', {
      host: env.API_HOST,
      port: env.API_PORT,
      environment: env.APP_ENV,
    });

    recoverActiveTimersOnBoot()
      .then((sessions) => {
        logger.info('timer_recovery_complete', { openSessionCount: sessions.length });
      })
      .catch((err) => {
        logger.warn('timer_recovery_skipped_or_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
  });

  return { app, httpServer, io };
}

if (require.main === module) {
  startServer();
}
