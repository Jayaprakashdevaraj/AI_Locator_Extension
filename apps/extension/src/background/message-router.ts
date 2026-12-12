import {
  CONTRACT_VERSION,
  ContentPingDataSchema,
  LocatorTestResultSchema,
  messageResultSchema,
  PickerStateDataSchema,
  RevalidateResultSchema,
  ServiceWorkerRequestSchema,
  type ContentPingData,
  type ContentRequest,
  type ErrorCode,
  type LocatorTestResult,
  type MessageResult,
  type PickerStateData,
  type RevalidateResult,
  type SwPingData,
  type TabContextData,
} from '@ai-locator/shared';
import type { z } from 'zod';
import { inspectableOrigin, originPattern } from '../shared/origin';

/** Minimal sender shape (subset of chrome.runtime.MessageSender) to keep the router testable. */
export interface SenderInfo {
  id?: string;
  url?: string;
  tab?: unknown;
}

export interface ActiveTab {
  id: number;
  /** Only visible to the extension with activeTab or a host permission for the page. */
  url?: string;
}

/** Browser side effects are injected so the router is a pure, unit-testable function. */
export interface RouterDeps {
  runtimeId: string;
  sidePanelUrl: string;
  now: () => Date;
  getActiveTab: () => Promise<ActiveTab | undefined>;
  hasHostPermission: (originPattern: string) => Promise<boolean>;
  injectContentScript: (tabId: number) => Promise<void>;
  sendToContent: (tabId: number, message: ContentRequest) => Promise<unknown>;
}

export type RouterResult =
  | MessageResult<SwPingData>
  | MessageResult<ContentPingData>
  | MessageResult<TabContextData>
  | MessageResult<PickerStateData>
  | MessageResult<RevalidateResult>
  | MessageResult<LocatorTestResult>;

interface Failure {
  ok: false;
  error: { code: ErrorCode; message: string };
}
const fail = (code: ErrorCode, message: string): Failure => ({
  ok: false,
  error: { code, message },
});

/**
 * Only the extension's own side panel may command the service worker.
 * Content scripts (which run inside untrusted pages) and other extensions are rejected.
 */
export function isTrustedSidePanelSender(sender: SenderInfo, deps: RouterDeps): boolean {
  if (sender.id !== deps.runtimeId) return false;
  if (sender.tab !== undefined) return false;
  if (typeof sender.url !== 'string') return false;
  const url = sender.url.split(/[?#]/, 1)[0];
  return url === deps.sidePanelUrl;
}

export async function routeMessage(
  rawMessage: unknown,
  sender: SenderInfo,
  deps: RouterDeps,
): Promise<RouterResult> {
  if (!isTrustedSidePanelSender(sender, deps)) {
    return fail('SECURITY_UNTRUSTED_SENDER', 'Message sender is not trusted');
  }
  const parsed = ServiceWorkerRequestSchema.safeParse(rawMessage);
  if (!parsed.success) {
    return fail('VALIDATION_INVALID_MESSAGE', 'Message does not match a known contract');
  }
  const message = parsed.data;

  switch (message.type) {
    case 'SW_PING':
      return {
        ok: true,
        data: { contractVersion: CONTRACT_VERSION, timestamp: deps.now().toISOString() },
      };
    case 'PAGE_CONNECTION_CHECK': {
      const tab = await deps.getActiveTab();
      if (!tab) return fail('INSPECT_NO_ACTIVE_TAB', 'No active tab found in the current window');
      return commandContent(deps, tab.id, { type: 'CONTENT_PING' }, ContentPingDataSchema);
    }
    case 'GET_TAB_CONTEXT':
      return getTabContext(deps);
    case 'START_INSPECTION':
      return commandContent(deps, message.tabId, { type: 'PICKER_START' }, PickerStateDataSchema);
    case 'STOP_INSPECTION':
      return commandContent(
        deps,
        message.tabId,
        { type: 'PICKER_STOP' },
        PickerStateDataSchema,
        false,
      );
    case 'UNMARK_ELEMENT':
      return commandContent(
        deps,
        message.tabId,
        { type: 'PICKER_UNMARK', captureId: message.captureId },
        PickerStateDataSchema,
        false,
      );
    case 'CLEAR_MARKS':
      return commandContent(
        deps,
        message.tabId,
        { type: 'PICKER_CLEAR' },
        PickerStateDataSchema,
        false,
      );
    case 'REVALIDATE_LOCATORS':
      // Inject: after a reload the page has a fresh agent that must re-find the element.
      return commandContent(
        deps,
        message.tabId,
        {
          type: 'LOCATORS_REVALIDATE',
          captureId: message.captureId,
          candidates: message.candidates,
          previous: message.previous,
        },
        RevalidateResultSchema,
      );
    case 'TEST_LOCATOR':
      return commandContent(
        deps,
        message.tabId,
        {
          type: 'LOCATOR_TEST',
          locator: message.locator,
          ...(message.captureId !== undefined ? { captureId: message.captureId } : {}),
        },
        LocatorTestResultSchema,
      );
    case 'CLEAR_TEST_HIGHLIGHTS':
      return commandContent(
        deps,
        message.tabId,
        { type: 'LOCATOR_TEST_CLEAR' },
        PickerStateDataSchema,
        false,
      );
  }
}

async function getTabContext(deps: RouterDeps): Promise<MessageResult<TabContextData>> {
  const tab = await deps.getActiveTab();
  if (!tab) return fail('INSPECT_NO_ACTIVE_TAB', 'No active tab found in the current window');
  const origin = inspectableOrigin(tab.url);
  if (!origin) {
    return {
      ok: true,
      data: {
        tabId: tab.id,
        origin: null,
        hostPermissionGranted: false,
        inspectable: false,
        reason: tab.url
          ? 'This page cannot be inspected (browser-internal page or Web Store).'
          : 'Click the AI Locator Generator toolbar icon (pin it from the puzzle-piece menu) ' +
            'while on this page to give the panel access to it.',
      },
    };
  }
  const granted = await deps.hasHostPermission(originPattern(origin)).catch(() => false);
  return {
    ok: true,
    data: { tabId: tab.id, origin, hostPermissionGranted: granted, inspectable: true },
  };
}

/**
 * Injects the (idempotent) content agent and sends it a command.
 * @param inject false for commands that only make sense if the agent is already present.
 */
async function commandContent<T extends z.ZodType>(
  deps: RouterDeps,
  tabId: number,
  message: ContentRequest,
  dataSchema: T,
  inject = true,
): Promise<MessageResult<z.output<T>>> {
  if (inject) {
    try {
      await deps.injectContentScript(tabId);
    } catch {
      return fail(
        'INSPECT_PAGE_NOT_ACCESSIBLE',
        'This page cannot be inspected (browser-internal page, Web Store, or site access not granted). ' +
          'Grant site access in the panel and retry.',
      );
    }
  }
  let response: unknown;
  try {
    response = await deps.sendToContent(tabId, message);
  } catch {
    return fail(
      'INSPECT_CONTENT_SCRIPT_UNAVAILABLE',
      'The page agent did not respond. Reload the page and retry.',
    );
  }
  // Content scripts live in untrusted pages: validate their reply like any external input.
  const result = messageResultSchema(dataSchema).safeParse(response);
  if (!result.success) {
    return fail('VALIDATION_INVALID_MESSAGE', 'The page agent returned an invalid response');
  }
  return result.data;
}
