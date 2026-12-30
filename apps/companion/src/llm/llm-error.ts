import type { ErrorCode, ErrorDetail, LlmProviderId } from '@ai-locator/shared';
import { LLM_LIMITS } from '@ai-locator/shared';
import { AppError } from '../errors.js';

/** Codes produced by a failed provider call, with our HTTP status and client guidance. */
const PROVIDER_ERRORS = {
  LLM_INVALID_KEY: { status: 424, message: 'The provider rejected the API key. Save a valid key.' },
  LLM_PERMISSION_DENIED: {
    status: 424,
    message: 'The API key is not allowed to use this model or endpoint.',
  },
  LLM_QUOTA_EXCEEDED: {
    status: 402,
    message: 'The provider account has no remaining credit or quota.',
  },
  LLM_RATE_LIMITED: {
    status: 429,
    message: 'The provider is rate limiting requests. Retry later.',
  },
  LLM_TIMEOUT: { status: 504, message: 'The provider did not answer in time.' },
  LLM_PROVIDER_UNAVAILABLE: {
    status: 503,
    message: 'The provider is unavailable or overloaded. Retry later.',
  },
  LLM_MODEL_NOT_FOUND: {
    status: 424,
    message: 'The provider does not offer this model to this key.',
  },
  LLM_BAD_REQUEST: { status: 502, message: 'The provider rejected the request.' },
  LLM_REFUSED: { status: 422, message: 'The model declined this request.' },
  LLM_OUTPUT_TRUNCATED: {
    status: 502,
    message: 'The model reply was cut off at the output-token limit.',
  },
} as const satisfies Partial<Record<ErrorCode, { status: number; message: string }>>;

export type ProviderErrorCode = keyof typeof PROVIDER_ERRORS;

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set([
  'LLM_RATE_LIMITED',
  'LLM_TIMEOUT',
  'LLM_PROVIDER_UNAVAILABLE',
]);

/** Failures where trying the user's secondary provider can help. */
const FALLBACK_ELIGIBLE: ReadonlySet<ProviderErrorCode> = new Set([
  'LLM_RATE_LIMITED',
  'LLM_TIMEOUT',
  'LLM_PROVIDER_UNAVAILABLE',
  'LLM_QUOTA_EXCEEDED',
]);

/**
 * A normalised provider failure. The message is ours, never the provider's: provider messages
 * can echo parts of the API key or of the prompt.
 */
export class LlmError extends AppError {
  readonly retryable: boolean;
  readonly fallbackEligible: boolean;

  constructor(
    readonly providerCode: ProviderErrorCode,
    readonly provider: LlmProviderId,
    readonly retryAfterMs?: number,
    details?: ErrorDetail[],
  ) {
    const spec = PROVIDER_ERRORS[providerCode];
    super(
      spec.status,
      providerCode,
      `${spec.message} (provider: ${provider})`,
      details,
      retryAfterMs !== undefined
        ? { 'retry-after': String(Math.max(1, Math.ceil(retryAfterMs / 1000))) }
        : undefined,
    );
    this.name = 'LlmError';
    this.retryable = RETRYABLE.has(providerCode);
    this.fallbackEligible = FALLBACK_ELIGIBLE.has(providerCode);
  }
}

/** Parses Retry-After (seconds or HTTP date) and OpenAI-style retry-after-ms. */
export function parseRetryAfterMs(
  headers: Headers | undefined,
  now: number = Date.now(),
): number | undefined {
  if (!headers) return undefined;
  const ms = headers.get('retry-after-ms');
  if (ms !== null && /^\d{1,9}(\.\d+)?$/.test(ms.trim())) return Math.ceil(Number(ms));
  const value = headers.get('retry-after')?.trim();
  if (!value) return undefined;
  if (/^\d{1,9}$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

export interface HttpErrorLike {
  status?: number | undefined;
  headers?: Headers | undefined;
  /** Provider error code/type where available (e.g. "insufficient_quota"). */
  providerType?: string | undefined;
}

/** Maps an HTTP failure from any provider to a normalised LlmError. */
export function fromHttpStatus(provider: LlmProviderId, error: HttpErrorLike): LlmError {
  const { status, headers } = error;
  const type = error.providerType ?? '';
  const retryAfterMs = parseRetryAfterMs(headers);
  switch (true) {
    case status === 401:
      return new LlmError('LLM_INVALID_KEY', provider);
    case status === 402 || /insufficient_quota|billing/.test(type):
      return new LlmError('LLM_QUOTA_EXCEEDED', provider);
    case status === 403:
      return new LlmError('LLM_PERMISSION_DENIED', provider);
    case status === 404:
      return new LlmError('LLM_MODEL_NOT_FOUND', provider);
    case status === 408 || status === 504:
      return new LlmError('LLM_TIMEOUT', provider, retryAfterMs);
    case status === 429:
      return new LlmError('LLM_RATE_LIMITED', provider, retryAfterMs);
    case status !== undefined && status >= 500:
      return new LlmError('LLM_PROVIDER_UNAVAILABLE', provider, retryAfterMs);
    default:
      return new LlmError('LLM_BAD_REQUEST', provider, undefined, [
        { path: 'providerStatus', message: String(status ?? 'none') },
      ]);
  }
}

/** Exponential backoff with full jitter, honouring Retry-After. undefined = do not retry. */
export function backoffMs(
  attempt: number,
  retryAfterMs: number | undefined,
  random: () => number = Math.random,
): number | undefined {
  if (retryAfterMs !== undefined) {
    return retryAfterMs > LLM_LIMITS.maxRetryAfterMs ? undefined : retryAfterMs;
  }
  const cap = Math.min(LLM_LIMITS.backoffMaxMs, LLM_LIMITS.backoffBaseMs * 2 ** attempt);
  return Math.round(cap / 2 + random() * (cap / 2));
}
