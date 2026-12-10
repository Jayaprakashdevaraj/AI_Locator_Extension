import '../shared/zod-config';
import {
  CapturedElementSchema,
  ContentRequestSchema,
  extractElement,
  type CapturedElement,
  type ContentEvent,
  type ContentPingData,
  type MessageResult,
  type PickerStateData,
} from '@ai-locator/shared';
import { Picker } from './picker';

/**
 * Content inspection agent. Runs in the extension's ISOLATED world: page scripts cannot read its
 * variables or call it. Accepts commands only from this extension. Never reads form-control
 * values; extracted data is redacted here (and re-redacted by the side panel and companion).
 */
declare global {
  interface Window {
    __aiLocatorAgentInstalled?: boolean;
  }
}

function send(event: ContentEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Side panel closed: nothing to deliver to.
  });
}

function capture(elements: Element[], mode: 'replace' | 'append'): string[] {
  const now = new Date();
  const captured: CapturedElement[] = [];
  for (const el of elements) {
    const extracted = extractElement(el, {
      source: 'live-page',
      captureId: crypto.randomUUID(),
      now,
      includeBoundingBox: true,
    });
    // Validate our own output too: never emit data that violates the contract.
    if (CapturedElementSchema.safeParse(extracted).success) captured.push(extracted);
  }
  if (captured.length > 0) send({ type: 'ELEMENTS_CAPTURED', mode, elements: captured });
  return captured.map((c) => c.captureId);
}

function install(): void {
  // Idempotent: the service worker injects the script before every command.
  if (window.__aiLocatorAgentInstalled === true) return;
  window.__aiLocatorAgentInstalled = true;

  const picker = new Picker({
    onCapture: capture,
    onStop: (reason) => {
      send({ type: 'PICKER_STOPPED', reason });
    },
  });

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
    const parsed = ContentRequestSchema.safeParse(message);
    if (!parsed.success) {
      const rejected: MessageResult<never> = {
        ok: false,
        error: { code: 'VALIDATION_INVALID_MESSAGE', message: 'Unknown message' },
      };
      sendResponse(rejected);
      return false;
    }
    const state = (): MessageResult<PickerStateData> => ({
      ok: true,
      data: { active: picker.active },
    });

    switch (parsed.data.type) {
      case 'CONTENT_PING': {
        const result: MessageResult<ContentPingData> = {
          ok: true,
          data: {
            ready: true,
            documentReadyState: document.readyState,
            isTopFrame: window === window.top,
          },
        };
        sendResponse(result);
        break;
      }
      case 'PICKER_START':
        picker.start();
        sendResponse(state());
        break;
      case 'PICKER_STOP':
        picker.stop();
        sendResponse(state());
        break;
      case 'PICKER_UNMARK':
        picker.unmark(parsed.data.captureId);
        sendResponse(state());
        break;
      case 'PICKER_CLEAR':
        picker.clearMarks();
        sendResponse(state());
        break;
    }
    return false;
  });
}

install();
