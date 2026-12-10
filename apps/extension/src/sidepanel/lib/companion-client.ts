import { HealthResponseSchema } from '@ai-locator/shared';
import { COMPANION_BASE_URL } from '../../shared/constants';

export type CompanionStatus = { state: 'online' } | { state: 'offline'; reason: string };

const TIMEOUT_MS = 3000;

/** Liveness check only. Authenticated calls (token pairing) arrive in a later phase. */
export async function checkCompanionHealth(): Promise<CompanionStatus> {
  try {
    const res = await fetch(`${COMPANION_BASE_URL}/health`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 403) {
      return {
        state: 'offline',
        reason: 'Companion rejected this extension origin. Add it to COMPANION_ALLOWED_ORIGINS.',
      };
    }
    if (!res.ok) return { state: 'offline', reason: `Companion responded with HTTP ${res.status}` };
    const parsed = HealthResponseSchema.safeParse(await res.json());
    return parsed.success
      ? { state: 'online' }
      : { state: 'offline', reason: 'Unexpected response from companion' };
  } catch {
    return { state: 'offline', reason: 'Companion is not running on 127.0.0.1:47615' };
  }
}
