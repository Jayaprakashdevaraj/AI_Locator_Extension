import { z } from 'zod';
import { ErrorCodeSchema } from '../errors.js';
import { DOM_LIMITS } from '../limits.js';
import { AttributesSchema, CapturedElementSchema, TagNameSchema } from './dom.js';
import { LOCATOR_LIMITS } from '../limits.js';
import { LocatorInputSchema, LocatorSetSchema } from './locators.js';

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

const TabIdSchema = z.int().nonnegative().max(2_147_483_647);

/** Fields shared by the side-panel request and the content-script command. */
const RevalidateFields = {
  captureId: z.uuid(),
  /** Candidates from the previous capture, best first; used to re-find the element after a reload. */
  candidates: z.array(LocatorInputSchema).max(LOCATOR_LIMITS.maxLocatorsPerRequest),
  previous: z.strictObject({ tagName: TagNameSchema, attributes: AttributesSchema }),
};
const TestLocatorFields = {
  locator: LocatorInputSchema,
  /** When set, also report whether the locator resolves to this captured element. */
  captureId: z.uuid().optional(),
};

export const ServiceWorkerRequestSchema = z.discriminatedUnion('type', [
  SwPingRequestSchema,
  PageConnectionCheckRequestSchema,
  z.strictObject({ type: z.literal('GET_TAB_CONTEXT') }),
  z.strictObject({ type: z.literal('START_INSPECTION'), tabId: TabIdSchema }),
  z.strictObject({ type: z.literal('STOP_INSPECTION'), tabId: TabIdSchema }),
  z.strictObject({ type: z.literal('UNMARK_ELEMENT'), tabId: TabIdSchema, captureId: z.uuid() }),
  z.strictObject({ type: z.literal('CLEAR_MARKS'), tabId: TabIdSchema }),
  z.strictObject({
    type: z.literal('REVALIDATE_LOCATORS'),
    tabId: TabIdSchema,
    ...RevalidateFields,
  }),
  z.strictObject({ type: z.literal('TEST_LOCATOR'), tabId: TabIdSchema, ...TestLocatorFields }),
  z.strictObject({ type: z.literal('CLEAR_TEST_HIGHLIGHTS'), tabId: TabIdSchema }),
]);
export type ServiceWorkerRequest = z.infer<typeof ServiceWorkerRequestSchema>;

// ---- Service worker -> content script --------------------------------------------------------
export const ContentPingRequestSchema = z.object({ type: z.literal('CONTENT_PING') }).strict();
export const ContentRequestSchema = z.discriminatedUnion('type', [
  ContentPingRequestSchema,
  z.strictObject({ type: z.literal('PICKER_START') }),
  z.strictObject({ type: z.literal('PICKER_STOP') }),
  z.strictObject({ type: z.literal('PICKER_UNMARK'), captureId: z.uuid() }),
  z.strictObject({ type: z.literal('PICKER_CLEAR') }),
  z.strictObject({ type: z.literal('LOCATORS_REVALIDATE'), ...RevalidateFields }),
  z.strictObject({ type: z.literal('LOCATOR_TEST'), ...TestLocatorFields }),
  z.strictObject({ type: z.literal('LOCATOR_TEST_CLEAR') }),
]);
export type ContentRequest = z.infer<typeof ContentRequestSchema>;

// ---- Content script -> side panel (events) ---------------------------------------------------
export const ContentEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('ELEMENTS_CAPTURED'),
    /** replace = plain click/drag (new selection), append = Shift held. */
    mode: z.enum(['replace', 'append']),
    elements: z.array(CapturedElementSchema).min(1).max(DOM_LIMITS.maxAreaElements),
    /** Locators measured on the live page, keyed by captureId. */
    locatorSets: z.array(LocatorSetSchema).max(DOM_LIMITS.maxAreaElements),
  }),
  z.strictObject({
    type: z.literal('PICKER_STOPPED'),
    reason: z.enum(['escape', 'page-hide']),
  }),
]);
export type ContentEvent = z.infer<typeof ContentEventSchema>;

// ---- Service worker -> side panel (events) ---------------------------------------------------
/** Sent after a toolbar-icon click granted temporary (activeTab) access to the current tab. */
export const ServiceWorkerEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('TAB_ACCESS_CHANGED') }),
]);
export type ServiceWorkerEvent = z.infer<typeof ServiceWorkerEventSchema>;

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

/** Origin is only known when the extension has access to the tab (activeTab or host permission). */
export const TabContextDataSchema = z.strictObject({
  tabId: TabIdSchema,
  origin: z.string().max(300).nullable(),
  hostPermissionGranted: z.boolean(),
  inspectable: z.boolean(),
  reason: z.string().max(300).optional(),
});
export type TabContextData = z.infer<typeof TabContextDataSchema>;

export const PickerStateDataSchema = z.strictObject({ active: z.boolean() });
export type PickerStateData = z.infer<typeof PickerStateDataSchema>;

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
