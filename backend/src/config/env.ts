import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:5173,http://localhost:5173'),
  DATABASE_URL: z.string().min(1).default('postgresql://workforce_app:CHANGE_ME_LOCAL_ONLY@127.0.0.1:5432/workforce_demo'),
  JWT_ISSUER: z.string().min(1).default('factory-workforce-monitor'),
  JWT_AUDIENCE: z.string().min(1).default('factory-workforce-monitor-clients'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-only-change-before-running-locally-123456'),
  JWT_REFRESH_PEPPER: z.string().min(16).default('dev-only-refresh-pepper-change-me-123456'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).default(604800),
  AI_SERVICE_ID: z.string().min(1).default('ai-edge-local-01'),
  AI_SERVICE_TOKEN: z.string().min(16).default('dev-only-ai-service-token-change-me-123456'),
  AI_EVENT_MAX_AGE_SECONDS: z.coerce.number().int().min(10).default(120),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}

export const env = loadEnv();
