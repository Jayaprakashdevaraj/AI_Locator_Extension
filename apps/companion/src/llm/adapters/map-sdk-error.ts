import type { LlmProviderId } from '@ai-locator/shared';
import { AppError } from '../../errors.js';
import { EgressBlockedError } from '../egress.js';
import { fromHttpStatus, LlmError } from '../llm-error.js';

/**
 * The three official SDKs share one error shape (Stainless-generated): APIError with `status` and
 * `headers`, plus APIConnectionError / APIConnectionTimeoutError / APIUserAbortError. Each adapter
 * passes its own SDK's classes so the mapping stays type-checked per SDK.
 */
export interface SdkErrorClasses {
  APIError: abstract new (...args: never[]) => Error & { status?: number; headers?: Headers };
  APIConnectionError: abstract new (...args: never[]) => Error;
  APIConnectionTimeoutError: abstract new (...args: never[]) => Error;
  APIUserAbortError: abstract new (...args: never[]) => Error;
}

function providerType(err: unknown): string | undefined {
  // Shapes differ: OpenAI exposes .type/.code; Anthropic .type and .error.error.type; Groq only
  // the raw body in .error ({ error: { type, code } }).
  interface Body {
    type?: unknown;
    code?: unknown;
    error?: { type?: unknown; code?: unknown };
  }
  const e = err as Body & { error?: Body };
  const candidates = [
    e.code,
    e.type,
    e.error?.code,
    e.error?.type,
    e.error?.error?.code,
    e.error?.error?.type,
  ];
  for (const v of candidates) {
    if (typeof v === 'string' && v.length <= 100) return v;
  }
  return undefined;
}

function hasEgressCause(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    if (current instanceof EgressBlockedError) return true;
    current = current.cause;
  }
  return false;
}

export function mapSdkError(provider: LlmProviderId, err: unknown, sdk: SdkErrorClasses): Error {
  if (err instanceof LlmError || err instanceof AppError) return err;
  if (hasEgressCause(err)) {
    return new AppError(500, 'SYSTEM_INTERNAL_ERROR', 'Outbound request blocked by policy');
  }
  // Order matters: the timeout/abort/connection classes extend APIError.
  if (err instanceof sdk.APIConnectionTimeoutError || err instanceof sdk.APIUserAbortError) {
    return new LlmError('LLM_TIMEOUT', provider);
  }
  if (err instanceof sdk.APIConnectionError) {
    return new LlmError('LLM_PROVIDER_UNAVAILABLE', provider);
  }
  if (err instanceof sdk.APIError) {
    return fromHttpStatus(provider, {
      status: err.status,
      headers: err.headers,
      providerType: providerType(err),
    });
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return new LlmError('LLM_TIMEOUT', provider);
  }
  return new AppError(500, 'SYSTEM_INTERNAL_ERROR', 'Unexpected provider client error');
}
