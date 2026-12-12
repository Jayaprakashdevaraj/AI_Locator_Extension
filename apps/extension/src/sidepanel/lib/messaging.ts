import {
  ContentPingDataSchema,
  LocatorTestResultSchema,
  messageResultSchema,
  PickerStateDataSchema,
  RevalidateResultSchema,
  SwPingDataSchema,
  TabContextDataSchema,
  type ContentPingData,
  type LocatorInput,
  type LocatorTestResult,
  type MessageResult,
  type PickerStateData,
  type RevalidateResult,
  type ServiceWorkerRequest,
  type SwPingData,
  type TabContextData,
} from '@ai-locator/shared';
import type { z } from 'zod';

async function send<T extends z.ZodType>(
  request: ServiceWorkerRequest,
  dataSchema: T,
): Promise<MessageResult<z.output<T>>> {
  try {
    const raw: unknown = await chrome.runtime.sendMessage(request);
    const parsed = messageResultSchema(dataSchema).safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_INVALID_MESSAGE',
          message: 'Invalid response from service worker',
        },
      };
    }
    return parsed.data;
  } catch {
    return {
      ok: false,
      error: { code: 'SYSTEM_INTERNAL_ERROR', message: 'Service worker is unavailable' },
    };
  }
}

export const pingServiceWorker = (): Promise<MessageResult<SwPingData>> =>
  send({ type: 'SW_PING' }, SwPingDataSchema);

export const checkPageConnection = (): Promise<MessageResult<ContentPingData>> =>
  send({ type: 'PAGE_CONNECTION_CHECK' }, ContentPingDataSchema);

export const getTabContext = (): Promise<MessageResult<TabContextData>> =>
  send({ type: 'GET_TAB_CONTEXT' }, TabContextDataSchema);

export const startInspection = (tabId: number): Promise<MessageResult<PickerStateData>> =>
  send({ type: 'START_INSPECTION', tabId }, PickerStateDataSchema);

export const stopInspection = (tabId: number): Promise<MessageResult<PickerStateData>> =>
  send({ type: 'STOP_INSPECTION', tabId }, PickerStateDataSchema);

export const unmarkElement = (
  tabId: number,
  captureId: string,
): Promise<MessageResult<PickerStateData>> =>
  send({ type: 'UNMARK_ELEMENT', tabId, captureId }, PickerStateDataSchema);

export const clearMarks = (tabId: number): Promise<MessageResult<PickerStateData>> =>
  send({ type: 'CLEAR_MARKS', tabId }, PickerStateDataSchema);

export const revalidateLocators = (
  tabId: number,
  captureId: string,
  candidates: LocatorInput[],
  previous: { tagName: string; attributes: Record<string, string> },
): Promise<MessageResult<RevalidateResult>> =>
  send(
    { type: 'REVALIDATE_LOCATORS', tabId, captureId, candidates, previous },
    RevalidateResultSchema,
  );

export const testLocator = (
  tabId: number,
  locator: LocatorInput,
  captureId?: string,
): Promise<MessageResult<LocatorTestResult>> =>
  send(
    { type: 'TEST_LOCATOR', tabId, locator, ...(captureId !== undefined ? { captureId } : {}) },
    LocatorTestResultSchema,
  );

export const clearTestHighlights = (tabId: number): Promise<MessageResult<PickerStateData>> =>
  send({ type: 'CLEAR_TEST_HIGHLIGHTS', tabId }, PickerStateDataSchema);
