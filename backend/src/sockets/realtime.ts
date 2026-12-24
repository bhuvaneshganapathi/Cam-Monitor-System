import type { Server as SocketIOServer } from 'socket.io';
import { logger } from '../config/logger.js';
import { verifyAccessToken } from '../middleware/auth.js';

let ioInstance: SocketIOServer | null = null;

export function attachSocketServer(io: SocketIOServer): void {
  ioInstance = io;

  io.use((socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');

    if (!token) {
      next(new Error('UNAUTHORIZED'));
      return;
    }

    try {
      const auth = verifyAccessToken(token);
      socket.data.auth = auth;
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const auth = socket.data.auth;
    if (!auth) {
      socket.disconnect(true);
      return;
    }

    // Scope socket subscriptions by role, factory, department, and worker
    if (auth.isSuperAdmin) {
      socket.join('global:super_admin');
    }
    for (const factoryId of auth.factoryIds) {
      if (auth.roles.includes('FACTORY_ADMIN') || auth.roles.includes('SYSTEM_OPERATOR')) {
        socket.join(`factory:${factoryId}`);
      }
      if (auth.roles.includes('SUPERVISOR')) {
        if (auth.departmentIds.length > 0) {
          for (const deptId of auth.departmentIds) {
            socket.join(`department:${deptId}`);
          }
        } else {
          socket.join(`factory:${factoryId}`);
        }
      }
    }
    if (auth.workerId) {
      socket.join(`worker:${auth.workerId}`);
    }

    logger.debug('socket_connected', { userId: auth.userId, roles: auth.roles });

    socket.on('disconnect', () => {
      logger.debug('socket_disconnected', { userId: auth.userId });
    });
  });
}

export interface ScopedEmitTarget {
  factoryId?: string;
  departmentId?: string | null;
  workerId?: string | null;
}

export function emitScopedEvent(event: string, payload: unknown, target: ScopedEmitTarget): void {
  if (!ioInstance) return;

  const rooms = new Set<string>(['global:super_admin']);
  if (target.factoryId) {
    rooms.add(`factory:${target.factoryId}`);
  }
  if (target.departmentId) {
    rooms.add(`department:${target.departmentId}`);
  }
  if (target.workerId) {
    rooms.add(`worker:${target.workerId}`);
  }

  let emitter = ioInstance.to('global:super_admin');
  for (const room of rooms) {
    if (room !== 'global:super_admin') {
      emitter = emitter.to(room);
    }
  }
  emitter.emit(event, payload);
}
