import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
} from './auth.schemas.js';
import {
  buildAuthContext,
  changeUserPassword,
  loginWithPassword,
  logoutSession,
  rotateRefreshToken,
} from './auth.service.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.APP_ENV === 'test' ? 1000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const payload = loginSchema.parse(req.body);
  const result = await loginWithPassword(
    payload.email,
    payload.password,
    payload.mfaCode,
    req.ip ?? null
  );
  res.json(result);
});

authRouter.post('/refresh', async (req, res) => {
  const payload = refreshSchema.parse(req.body);
  const result = await rotateRefreshToken(payload.refreshToken, req.ip ?? null);
  res.json(result);
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  const payload = logoutSchema.parse(req.body ?? {});
  await logoutSession(req.auth?.userId, payload.refreshToken, req.ip ?? null);
  res.status(204).send();
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const payload = changePasswordSchema.parse(req.body);
  await changeUserPassword(
    req.auth!.userId,
    payload.currentPassword,
    payload.newPassword,
    req.ip ?? null
  );
  res.json({ status: 'password_updated' });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const { context, mustChangePassword, mfaEnabled } = await buildAuthContext(req.auth!.userId);
  res.json({
    user: {
      ...context,
      mustChangePassword,
      mfaEnabled,
    },
  });
});
