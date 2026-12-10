import '../shared/zod-config';
import { ContentRequestSchema, type ContentPingData, type MessageResult } from '@ai-locator/shared';

/**
 * Content inspection agent (Phase 0: connectivity only).
 * Runs in the extension's isolated world: page scripts cannot read its variables or call it.
 * It accepts messages only from this extension and never reads form values or page text.
 */
declare global {
  interface Window {
    __aiLocatorAgentInstalled?: boolean;
  }
}

function install(): void {
  // Idempotent: the service worker may inject the script more than once.
  if (window.__aiLocatorAgentInstalled === true) return;
  window.__aiLocatorAgentInstalled = true;

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    const parsed = ContentRequestSchema.safeParse(message);
    if (!parsed.success) {
      const rejected: MessageResult<never> = {
        ok: false,
        error: { code: 'VALIDATION_INVALID_MESSAGE', message: 'Unknown message' },
      };
      sendResponse(rejected);
      return false;
    }
    // Only CONTENT_PING exists in Phase 0; new message types extend ContentRequestSchema.
    const result: MessageResult<ContentPingData> = {
      ok: true,
      data: {
        ready: true,
        documentReadyState: document.readyState,
        isTopFrame: window === window.top,
      },
    };
    sendResponse(result);
    return false;
  });
}

install();
