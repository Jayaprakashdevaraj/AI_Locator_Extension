import { z } from 'zod';

/**
 * Error taxonomy (architecture §15). Codes are stable public identifiers;
 * add new codes, never repurpose existing ones.
 */
export const ERROR_CODES = [
  // SECURITY_*
  'SECURITY_UNAUTHORIZED',
  'SECURITY_FORBIDDEN_HOST',
  'SECURITY_FORBIDDEN_ORIGIN',
  'SECURITY_RATE_LIMITED',
  'SECURITY_UNTRUSTED_SENDER',
  // VALIDATION_*
  'VALIDATION_INVALID_REQUEST',
  'VALIDATION_PAYLOAD_TOO_LARGE',
  'VALIDATION_UNSUPPORTED_MEDIA_TYPE',
  'VALIDATION_PRECONDITION_FAILED',
  'VALIDATION_INVALID_MESSAGE',
  'VALIDATION_PRECONDITION_REQUIRED',
  // INSPECT_*
  'INSPECT_NO_ACTIVE_TAB',
  'INSPECT_PAGE_NOT_ACCESSIBLE',
  'INSPECT_CONTENT_SCRIPT_UNAVAILABLE',
  'INSPECT_PERMISSION_REQUIRED',
  'INSPECT_SESSION_NOT_FOUND',
  'INSPECT_ELEMENT_NOT_FOUND',
  'INSPECT_ELEMENT_LIMIT',
  // DOM_*
  'DOM_INVALID_SELECTOR',
  'DOM_TOO_COMPLEX',
  // LOCATOR_*
  'LOCATOR_INVALID_EXPRESSION',
  'LOCATOR_TARGET_NOT_FOUND',
  'LOCATOR_TOO_COMPLEX',
  'LOCATOR_NOT_APPLICABLE',
  // LIBRARY_*
  'LIBRARY_ENTRY_NOT_FOUND',
  'LIBRARY_DUPLICATE',
  'LIBRARY_FULL',
  'LIBRARY_SENSITIVE_CONTENT',
  // SYSTEM_*
  'SYSTEM_NOT_FOUND',
  'SYSTEM_METHOD_NOT_ALLOWED',
  'SYSTEM_INTERNAL_ERROR',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorDetailSchema = z
  .object({
    path: z.string(),
    message: z.string(),
  })
  .strict();
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

/** Uniform REST error envelope. Never contains stack traces or secrets. */
export const ApiErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: ErrorCodeSchema,
        message: z.string(),
        requestId: z.string(),
        details: z.array(ErrorDetailSchema).optional(),
      })
      .strict(),
  })
  .strict();
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
