import type { z } from 'zod';
import { AppError, zodDetails } from '../errors.js';

/** Parse untrusted input against a schema or throw a 400 VALIDATION_INVALID_REQUEST. */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(
      400,
      'VALIDATION_INVALID_REQUEST',
      'Request validation failed',
      zodDetails(result.error),
    );
  }
  return result.data;
}
