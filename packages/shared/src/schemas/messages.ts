import { z } from 'zod';
import { ErrorCodeSchema } from '../errors.js';

/**
 * Internal extension messaging contracts.
 * Every message crossing a context boundary (side panel <-> service worker <-> content script)
 * MUST be parsed with these schemas; unknown types/fields are rejected.
 */

// ---- Side panel -> service worker ------------------------------------------------------------
export const SwPingRequestSchema = z.object({ type: z.literal('SW_PING') }).strict();
export const PageConnectionCheckRequestSchema = z
  .object({ type: z.literal('PAGE_CONNECTION_CHECK') })
  .strict();

export const ServiceWorkerRequestSchema = z.discriminatedUnion('type', [
  SwPingRequestSchema,
  PageConnectionCheckRequestSchema,
]);
export type ServiceWorkerRequest = z.infer<typeof ServiceWorkerRequestSchema>;

// ---- Service worker -> content script --------------------------------------------------------
export const ContentPingRequestSchema = z.object({ type: z.literal('CONTENT_PING') }).strict();
export const ContentRequestSchema = z.discriminatedUnion('type', [ContentPingRequestSchema]);
export type ContentRequest = z.infer<typeof ContentRequestSchema>;

// ---- Payloads --------------------------------------------------------------------------------
export const SwPingDataSchema = z
  .object({
    contractVersion: z.string(),
    timestamp: z.iso.datetime(),
  })
  .strict();
export type SwPingData = z.infer<typeof SwPingDataSchema>;

/** Deliberately minimal: no URL, title or page content (data minimisation). */
export const ContentPingDataSchema = z
  .object({
    ready: z.literal(true),
    documentReadyState: z.enum(['loading', 'interactive', 'complete']),
    isTopFrame: z.boolean(),
  })
  .strict();
export type ContentPingData = z.infer<typeof ContentPingDataSchema>;

// ---- Result envelope -------------------------------------------------------------------------
export const MessageErrorSchema = z
  .object({
    code: ErrorCodeSchema,
    message: z.string(),
  })
  .strict();
export type MessageError = z.infer<typeof MessageErrorSchema>;

export type MessageResult<T> = { ok: true; data: T } | { ok: false; error: MessageError };

export function messageResultSchema<T extends z.ZodType>(
  data: T,
): z.ZodType<MessageResult<z.output<T>>> {
  return z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), data }).strict(),
    z.object({ ok: z.literal(false), error: MessageErrorSchema }).strict(),
  ]) as z.ZodType<MessageResult<z.output<T>>>;
}
