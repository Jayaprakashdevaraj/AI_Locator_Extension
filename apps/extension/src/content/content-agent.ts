import '../shared/zod-config';
import {
  CapturedElementSchema,
  ContentRequestSchema,
  LOCATOR_LIMITS,
  LocatorSetSchema,
  compareAttributes,
  evaluateLocator,
  extractElement,
  fingerprintMatches,
  generateLocators,
  type CapturedElement,
  type ContentEvent,
  type ContentPingData,
  type LocatorInput,
  type LocatorSet,
  type LocatorTestResult,
  type MessageResult,
  type PickerStateData,
  type QueryRoot,
  type RevalidateResult,
} from '@ai-locator/shared';
import { Overlay } from './overlay';
import { Picker } from './picker';

/**
 * Content inspection agent. Runs in the extension's ISOLATED world: page scripts cannot read its
 * variables or call it. Accepts commands only from this extension. Never reads form-control
 * values; extracted data is redacted here (and re-redacted by the side panel and companion).
 * Locators are generated and MEASURED here, against the live DOM, then sent to the side panel.
 */
declare global {
  interface Window {
    __aiLocatorAgentInstalled?: boolean;
  }
}

const MAX_REGISTERED = 200;
const TEST_HIGHLIGHT_MS = 6000;

/** captureId -> captured node (weak: never keeps removed DOM alive). */
const registry = new Map<string, WeakRef<Element>>();

function register(captureId: string, el: Element): void {
  registry.delete(captureId);
  registry.set(captureId, new WeakRef(el));
  while (registry.size > MAX_REGISTERED) {
    const oldest = registry.keys().next().value;
    if (oldest === undefined) break;
    registry.delete(oldest);
  }
}

function liveElement(captureId: string): Element | undefined {
  const el = registry.get(captureId)?.deref();
  return el?.isConnected ? el : undefined;
}

function send(event: ContentEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Side panel closed: nothing to deliver to.
  });
}

function locatorsFor(el: Element, captureId: string): LocatorSet {
  return generateLocators(el, {
    captureId,
    context: 'live-page',
    now: new Date(),
    clock: () => performance.now(),
    budgetMs: LOCATOR_LIMITS.evaluationBudgetMs,
  });
}

function capture(elements: Element[], mode: 'replace' | 'append'): string[] {
  const now = new Date();
  const captured: CapturedElement[] = [];
  const locatorSets: LocatorSet[] = [];
  for (const el of elements) {
    const captureId = crypto.randomUUID();
    const extracted = extractElement(el, {
      source: 'live-page',
      captureId,
      now,
      includeBoundingBox: true,
    });
    // Validate our own output too: never emit data that violates the contract.
    if (!CapturedElementSchema.safeParse(extracted).success) continue;
    captured.push(extracted);
    register(captureId, el);
    const set = locatorsFor(el, captureId);
    if (LocatorSetSchema.safeParse(set).success) locatorSets.push(set);
  }
  if (captured.length > 0) {
    send({ type: 'ELEMENTS_CAPTURED', mode, elements: captured, locatorSets });
  }
  return captured.map((c) => c.captureId);
}

/** Identity can't be verified for a re-found element: downgrade verification claims. */
function withoutIdentityClaims(set: LocatorSet, note: string): LocatorSet {
  return {
    ...set,
    candidates: set.candidates.map((c) =>
      c.intendedElement === 'verified'
        ? {
            ...c,
            intendedElement: 'not-checked' as const,
            validation:
              c.validation === 'intended-element-verified'
                ? ('dom-validated' as const)
                : c.validation,
          }
        : c,
    ),
    notes: [note, ...set.notes].slice(0, 10),
  };
}

function revalidate(
  captureId: string,
  candidates: LocatorInput[],
  previous: { tagName: string; attributes: Record<string, string> },
): RevalidateResult {
  const now = new Date();
  const snapshotOf = (el: Element): CapturedElement =>
    extractElement(el, { source: 'live-page', captureId, now, includeBoundingBox: false });

  const original = liveElement(captureId);
  if (original) {
    const snapshot = snapshotOf(original);
    const set = locatorsFor(original, captureId);
    return {
      found: true,
      stale: false,
      locators: {
        ...set,
        snapshots: 2,
        attributeEvidence: compareAttributes(previous.attributes, snapshot.attributes),
      },
      attributes: snapshot.attributes,
    };
  }

  // The captured node is gone (reload / re-render): re-find it with the previous locators.
  for (const candidate of candidates) {
    const { evaluation, matches } = evaluateLocator(document, candidate);
    const el = matches[0];
    if (evaluation.uniqueness !== 'unique' || !el) continue;
    register(captureId, el);
    const snapshot = snapshotOf(el);
    const fingerprintMatch = fingerprintMatches(previous, {
      tagName: snapshot.tagName,
      attributes: snapshot.attributes,
    });
    const set = withoutIdentityClaims(
      locatorsFor(el, captureId),
      `The page changed since capture. Re-found with ${candidate.strategy} "${candidate.expression.slice(0, 80)}"; ` +
        `identity cannot be verified (${fingerprintMatch ? 'attributes match the original: likely the same element' : 'attributes differ from the original: check it'}).`,
    );
    return {
      found: true,
      stale: true,
      foundBy: candidate,
      fingerprintMatch,
      locators: {
        ...set,
        snapshots: 2,
        attributeEvidence: compareAttributes(previous.attributes, snapshot.attributes),
      },
      attributes: snapshot.attributes,
    };
  }
  return {
    found: false,
    stale: true,
    reason:
      'The captured element is no longer on the page and none of its locators matches exactly one element.',
  };
}

let testOverlay: Overlay | null = null;
let testTimer = 0;

function clearTestHighlights(): void {
  window.clearTimeout(testTimer);
  window.removeEventListener('scroll', clearTestHighlights, { capture: true });
  testOverlay?.destroy();
  testOverlay = null;
}

function testLocator(locator: LocatorInput, captureId?: string): LocatorTestResult {
  clearTestHighlights();
  const target = captureId ? liveElement(captureId) : undefined;
  const targetRoot = target?.getRootNode();
  // Test inside the selected element's shadow root when it lives in one.
  const root: QueryRoot = targetRoot?.nodeType === 11 ? (targetRoot as ShadowRoot) : document;
  const { evaluation, matches } = evaluateLocator(root, locator, target ?? null);
  if (matches.length > 0) {
    testOverlay = new Overlay({ banner: null });
    matches.forEach((el, i) => {
      testOverlay?.setMarker(`test-${i}`, el.getBoundingClientRect(), 'test');
    });
    testTimer = window.setTimeout(clearTestHighlights, TEST_HIGHLIGHT_MS);
    // Fixed-position boxes would drift on scroll: remove them instead.
    window.addEventListener('scroll', clearTestHighlights, { capture: true, passive: true });
  }
  return { evaluation, highlighted: matches.length };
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

    const request = parsed.data;
    switch (request.type) {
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
        picker.unmark(request.captureId);
        sendResponse(state());
        break;
      case 'PICKER_CLEAR':
        picker.clearMarks();
        sendResponse(state());
        break;
      case 'LOCATORS_REVALIDATE': {
        const result: MessageResult<RevalidateResult> = {
          ok: true,
          data: revalidate(request.captureId, request.candidates, request.previous),
        };
        sendResponse(result);
        break;
      }
      case 'LOCATOR_TEST': {
        const result: MessageResult<LocatorTestResult> = {
          ok: true,
          data: testLocator(request.locator, request.captureId),
        };
        sendResponse(result);
        break;
      }
      case 'LOCATOR_TEST_CLEAR':
        clearTestHighlights();
        sendResponse(state());
        break;
    }
    return false;
  });
}

install();
