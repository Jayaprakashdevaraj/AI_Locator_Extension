import {
  ContentPingDataSchema,
  messageResultSchema,
  SwPingDataSchema,
  type ContentPingData,
  type MessageResult,
  type ServiceWorkerRequest,
  type SwPingData,
} from '@ai-locator/shared';
import type { z } from 'zod';

async function send<T extends z.ZodType>(
  request: ServiceWorkerRequest,
  dataSchema: T,
): Promise<MessageResult<z.infer<T>>> {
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
