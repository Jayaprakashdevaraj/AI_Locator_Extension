import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { COMPANION_DEFAULT_PORT, LogLevelSchema } from '@ai-locator/shared';

/** The companion is a local tool: it must never listen on a non-loopback interface. */
export const BIND_HOST = '127.0.0.1';

const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

const EnvSchema = z.object({
  COMPANION_PORT: z.coerce.number().int().min(1024).max(65535).default(COMPANION_DEFAULT_PORT),
  COMPANION_ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((raw) =>
      raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    )
    .pipe(
      z.array(
        z.string().regex(EXTENSION_ORIGIN, 'must be chrome-extension://<32-char extension id>'),
      ),
    ),
  COMPANION_DATA_DIR: z
    .string()
    .optional()
    .transform((p) => (p === '' ? undefined : p))
    .refine((p) => p === undefined || isAbsolute(p), 'must be an absolute path'),
  COMPANION_LOG_LEVEL: LogLevelSchema.default('info'),
  COMPANION_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10_000).default(600),
  /** Offline test provider for Postman/automated tests. Never enable it in normal use. */
  COMPANION_ENABLE_MOCK_PROVIDER: z
    .enum(['true', 'false', ''])
    .default('false')
    .transform((v) => v === 'true'),
});

export interface CompanionConfig {
  readonly host: typeof BIND_HOST;
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  readonly dataDir: string;
  readonly logLevel: z.infer<typeof LogLevelSchema>;
  readonly rateLimitMax: number;
  readonly bodyLimitBytes: number;
  readonly enableMockProvider: boolean;
}

export function defaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    return join(env.LOCALAPPDATA, 'ai-locator-companion');
  }
  const base = env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return join(base, 'ai-locator-companion');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CompanionConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.map(String).join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid companion configuration: ${issues}`);
  }
  const e = parsed.data;
  return Object.freeze({
    host: BIND_HOST,
    port: e.COMPANION_PORT,
    allowedOrigins: Object.freeze([...e.COMPANION_ALLOWED_ORIGINS]),
    dataDir: e.COMPANION_DATA_DIR ?? defaultDataDir(env),
    logLevel: e.COMPANION_LOG_LEVEL,
    rateLimitMax: e.COMPANION_RATE_LIMIT_MAX,
    bodyLimitBytes: 1024 * 1024,
    enableMockProvider: e.COMPANION_ENABLE_MOCK_PROVIDER,
  });
}
