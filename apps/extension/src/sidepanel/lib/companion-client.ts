import { ApiErrorResponseSchema, HealthResponseSchema } from '@ai-locator/shared';
import type { z } from 'zod';
import { COMPANION_BASE_URL } from '../../shared/constants';
import { getToken } from './token-store';

export type CompanionStatus = { state: 'online' } | { state: 'offline'; reason: string };

export type ApiResult<T> =
  | { ok: true; data: T; etag: string | null }
  | { ok: false; status: number; code: string; message: string };

const TIMEOUT_MS = 10_000;
const OFFLINE_REASON = 'Companion is not running on 127.0.0.1:47615';

/**
 * Chrome omits `Origin` on extension GET requests but sends it on POST/PUT/DELETE, so a
 * missing allow-list entry only shows up on writes. Tell the user exactly what to configure.
 */
function forbiddenOriginHelp(): string {
  const origin = `chrome-extension://${chrome.runtime.id}`;
  return (
    `The companion does not allow this extension yet. Add ` +
    `COMPANION_ALLOWED_ORIGINS=${origin} to apps/companion/.env, then restart the companion.`
  );
}

/** Liveness check (no token needed). */
export async function checkCompanionHealth(): Promise<CompanionStatus> {
  try {
    const res = await fetch(`${COMPANION_BASE_URL}/health`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 403) {
      return { state: 'offline', reason: forbiddenOriginHelp() };
    }
    if (!res.ok) return { state: 'offline', reason: `Companion responded with HTTP ${res.status}` };
    const parsed = HealthResponseSchema.safeParse(await res.json());
    return parsed.success
      ? { state: 'online' }
      : { state: 'offline', reason: 'Unexpected response from companion' };
  } catch {
    return { state: 'offline', reason: OFFLINE_REASON };
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  /** Use this token instead of the stored one (e.g. to test before saving). */
  token?: string;
  /** Override the default 10 s timeout (AI calls can take minutes with retries/fallback). */
  timeoutMs?: number;
}

/**
 * Authenticated call to the companion. Every response body is validated with `schema`
 * (pass null for 204 responses). Never throws.
 */
export async function apiRequest<S extends z.ZodType>(
  path: string,
  schema: S | null,
  options: RequestOptions = {},
): Promise<ApiResult<z.output<S> | undefined>> {
  const token = options.token ?? (await getToken());
  if (!token) {
    return {
      ok: false,
      status: 0,
      code: 'COMPANION_NOT_PAIRED',
      message: 'Pair the companion in Settings first.',
    };
  }
  let res: Response;
  try {
    res = await fetch(`${COMPANION_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    return { ok: false, status: 0, code: 'COMPANION_OFFLINE', message: OFFLINE_REASON };
  }

  if (!res.ok) {
    const parsed = ApiErrorResponseSchema.safeParse(await res.json().catch(() => null));
    if (parsed.success && parsed.data.error.code === 'SECURITY_FORBIDDEN_ORIGIN') {
      return {
        ok: false,
        status: res.status,
        code: parsed.data.error.code,
        message: forbiddenOriginHelp(),
      };
    }
    return parsed.success
      ? {
          ok: false,
          status: res.status,
          code: parsed.data.error.code,
          message: parsed.data.error.message,
        }
      : { ok: false, status: res.status, code: 'COMPANION_ERROR', message: `HTTP ${res.status}` };
  }
  if (schema === null || res.status === 204)
    return { ok: true, data: undefined, etag: res.headers.get('etag') };

  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    return {
      ok: false,
      status: res.status,
      code: 'COMPANION_INVALID_RESPONSE',
      message: 'Unexpected response from companion',
    };
  }
  return { ok: true, data: parsed.data, etag: res.headers.get('etag') };
}
