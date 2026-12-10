import {
  CONTRACT_VERSION,
  ContentPingDataSchema,
  messageResultSchema,
  ServiceWorkerRequestSchema,
  type ContentPingData,
  type ErrorCode,
  type MessageResult,
  type SwPingData,
} from '@ai-locator/shared';

/** Minimal sender shape (subset of chrome.runtime.MessageSender) to keep the router testable. */
export interface SenderInfo {
  id?: string;
  url?: string;
  tab?: unknown;
}

/** Browser side effects are injected so the router is a pure, unit-testable function. */
export interface RouterDeps {
  runtimeId: string;
  sidePanelUrl: string;
  now: () => Date;
  getActiveTabId: () => Promise<number | undefined>;
  injectContentScript: (tabId: number) => Promise<void>;
  sendToContent: (tabId: number, message: unknown) => Promise<unknown>;
}

export type RouterResult = MessageResult<SwPingData> | MessageResult<ContentPingData>;

const fail = (
  code: ErrorCode,
  message: string,
): { ok: false; error: { code: ErrorCode; message: string } } => ({
  ok: false,
  error: { code, message },
});

const contentResultSchema = messageResultSchema(ContentPingDataSchema);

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

  switch (parsed.data.type) {
    case 'SW_PING':
      return {
        ok: true,
        data: { contractVersion: CONTRACT_VERSION, timestamp: deps.now().toISOString() },
      };
    case 'PAGE_CONNECTION_CHECK':
      return checkPageConnection(deps);
  }
}

async function checkPageConnection(deps: RouterDeps): Promise<MessageResult<ContentPingData>> {
  const tabId = await deps.getActiveTabId();
  if (tabId === undefined) {
    return fail('INSPECT_NO_ACTIVE_TAB', 'No active tab found in the current window');
  }
  try {
    await deps.injectContentScript(tabId);
  } catch {
    return fail(
      'INSPECT_PAGE_NOT_ACCESSIBLE',
      'This page cannot be inspected (browser-internal page, Web Store, or access not granted). ' +
        'Open a normal http(s) page, click the extension icon on it, and retry.',
    );
  }
  let response: unknown;
  try {
    response = await deps.sendToContent(tabId, { type: 'CONTENT_PING' });
  } catch {
    return fail(
      'INSPECT_CONTENT_SCRIPT_UNAVAILABLE',
      'The page agent did not respond. Reload the page and retry.',
    );
  }
  // Content scripts live in untrusted pages: validate their reply like any external input.
  const result = contentResultSchema.safeParse(response);
  if (!result.success) {
    return fail('VALIDATION_INVALID_MESSAGE', 'The page agent returned an invalid response');
  }
  return result.data;
}
