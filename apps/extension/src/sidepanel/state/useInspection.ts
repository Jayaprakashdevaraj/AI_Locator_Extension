import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AddElementsResponseSchema,
  CapturedElementSchema,
  ContentEventSchema,
  INSPECTION_LIMITS,
  InspectionSchema,
  LOCATOR_LIMITS,
  ServiceWorkerEventSchema,
  sanitizeCapturedElement,
  sanitizeLocatorSet,
  type CapturedElement,
  type LocatorInput,
  type LocatorSet,
  type LocatorTestResult,
  type MessageResult,
  type TabContextData,
} from '@ai-locator/shared';
import { originPattern } from '../../shared/origin';
import type { Status } from '../components/StatusLine';
import { apiRequest } from '../lib/companion-client';
import {
  clearMarks,
  clearTestHighlights,
  getTabContext,
  revalidateLocators,
  startInspection,
  stopInspection,
  testLocator,
  unmarkElement,
} from '../lib/messaging';

export interface SelectedItem {
  element: CapturedElement;
  /** Id assigned by the companion once synced. */
  elementId?: string;
  /** Ranked locators measured on the live page (or on pasted HTML by the companion). */
  locators?: LocatorSet;
  /** Live-page items: the tab and origin they were captured from. */
  tabId?: number;
  pageOrigin?: string;
  /** The page navigated/reloaded since the locators were measured. */
  stale?: boolean;
  /** Result of the last re-validation, if any. */
  revalidation?: {
    at: string;
    stale: boolean;
    foundBy?: LocatorInput;
    fingerprintMatch?: boolean;
  };
}

/** An element plus its locators, as delivered by the page agent or the companion. */
export interface IncomingElement {
  element: CapturedElement;
  locators?: LocatorSet;
}

export type SyncState =
  | { state: 'off'; message: string }
  | { state: 'ok'; inspectionId: string }
  | { state: 'error'; message: string };

const NOT_PAIRED: SyncState = {
  state: 'off',
  message: 'Companion not paired: selections are kept in this panel only.',
};

/** Identity used to avoid listing the same element twice. */
function localKey(e: CapturedElement): string {
  return JSON.stringify([
    e.source,
    e.tagName,
    e.nthOfType,
    Object.entries(e.attributes).sort(([a], [b]) => a.localeCompare(b)),
    e.parentPath.map((p) => [p.tagName, p.nthOfType]),
    e.shadowPath.map((s) => s.hostTagName),
  ]);
}

/** Re-validates and re-redacts elements (and their locators) that crossed a trust boundary. */
function cleanIncoming(incoming: readonly IncomingElement[]): IncomingElement[] {
  const result: IncomingElement[] = [];
  for (const { element, locators } of incoming) {
    const clean = sanitizeCapturedElement(element);
    if (!CapturedElementSchema.safeParse(clean).success) continue;
    const set = locators ? sanitizeLocatorSet(locators) : undefined;
    result.push({
      element: clean,
      ...(set?.captureId === clean.captureId ? { locators: set } : {}),
    });
  }
  return result;
}

export interface InspectionApi {
  tab: TabContextData | null;
  tabError: string | null;
  picking: boolean;
  items: SelectedItem[];
  sync: SyncState;
  notice: Status;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  removeItem: (captureId: string) => void;
  clearAll: () => void;
  addElements: (elements: IncomingElement[]) => void;
  refreshTab: () => Promise<void>;
  revalidate: (captureId: string) => Promise<void>;
  testLocator: (
    locator: LocatorInput,
    captureId?: string,
  ) => Promise<MessageResult<LocatorTestResult>>;
  clearTest: () => void;
}

export function useInspection(): InspectionApi {
  const [tab, setTab] = useState<TabContextData | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);
  const [pickingTabId, setPickingTabId] = useState<number | null>(null);
  const [items, setItems] = useState<SelectedItem[]>([]);
  const [sync, setSync] = useState<SyncState>(NOT_PAIRED);
  const [notice, setNotice] = useState<Status>({ kind: 'idle' });

  const itemsRef = useRef<SelectedItem[]>([]);
  const pickingRef = useRef<number | null>(null);
  const originRef = useRef<string | null>(null);
  const inspectionIdRef = useRef<string | null>(null);
  const syncChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    pickingRef.current = pickingTabId;
  }, [pickingTabId]);
  useEffect(() => {
    originRef.current = tab?.origin ?? null;
  }, [tab]);

  // ---- Companion synchronisation (best effort, serialised) ---------------------------------
  const enqueue = useCallback((task: () => Promise<void>): void => {
    syncChain.current = syncChain.current.then(task).catch(() => undefined);
  }, []);

  const ensureSession = useCallback(async (): Promise<string | null> => {
    if (inspectionIdRef.current) return inspectionIdRef.current;
    const origin = originRef.current;
    const res = await apiRequest('/inspections', InspectionSchema, {
      method: 'POST',
      body: origin ? { pageOrigin: origin } : {},
    });
    if (!res.ok || !res.data) {
      setSync(
        res.ok || res.code === 'COMPANION_NOT_PAIRED'
          ? NOT_PAIRED
          : { state: 'error', message: res.message },
      );
      return null;
    }
    inspectionIdRef.current = res.data.inspectionId;
    setSync({ state: 'ok', inspectionId: res.data.inspectionId });
    return res.data.inspectionId;
  }, []);

  const syncAdd = useCallback(
    (elements: CapturedElement[]) => {
      enqueue(async () => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const id = await ensureSession();
          if (!id) return;
          const assigned = new Map<string, string>();
          for (let i = 0; i < elements.length; i += INSPECTION_LIMITS.maxElementsPerRequest) {
            const chunk = elements.slice(i, i + INSPECTION_LIMITS.maxElementsPerRequest);
            const res = await apiRequest(`/inspections/${id}/elements`, AddElementsResponseSchema, {
              method: 'POST',
              body: { elements: chunk },
            });
            if (!res.ok || !res.data) {
              if (res.ok || res.code !== 'INSPECT_SESSION_NOT_FOUND') {
                setSync({ state: 'error', message: res.ok ? 'Unexpected response' : res.message });
                return;
              }
              inspectionIdRef.current = null; // expired: recreate and retry once
              break;
            }
            for (const a of res.data.added) assigned.set(a.captureId, a.elementId);
          }
          if (inspectionIdRef.current) {
            setItems((prev) =>
              prev.map((item) => {
                const elementId = assigned.get(item.element.captureId);
                return elementId ? { ...item, elementId } : item;
              }),
            );
            return;
          }
        }
      });
    },
    [enqueue, ensureSession],
  );

  const syncRemove = useCallback(
    (removed: SelectedItem[]) => {
      enqueue(async () => {
        const id = inspectionIdRef.current;
        if (!id) return;
        for (const item of removed) {
          if (!item.elementId) continue;
          await apiRequest(`/inspections/${id}/elements/${item.elementId}`, null, {
            method: 'DELETE',
          });
        }
      });
    },
    [enqueue],
  );

  // ---- Selection --------------------------------------------------------------------------
  const applyCaptured = useCallback(
    (incoming: IncomingElement[], mode: 'replace' | 'append', tabId?: number) => {
      const current = itemsRef.current;
      const removed =
        mode === 'replace' ? current.filter((i) => i.element.source === 'live-page') : [];
      const kept =
        mode === 'replace' ? current.filter((i) => i.element.source !== 'live-page') : current;
      const seen = new Set(kept.map((i) => localKey(i.element)));
      const added = incoming.filter(({ element }) => {
        const key = localKey(element);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const room = INSPECTION_LIMITS.maxElementsPerInspection - kept.length;
      const accepted = added.slice(0, Math.max(0, room));
      if (accepted.length < added.length) {
        setNotice({
          kind: 'error',
          code: 'INSPECT_ELEMENT_LIMIT',
          text: `At most ${INSPECTION_LIMITS.maxElementsPerInspection} elements can be selected.`,
        });
      }
      const origin = originRef.current;
      const next: SelectedItem[] = [
        ...kept,
        ...accepted.map(({ element, locators }) => ({
          element,
          ...(locators ? { locators } : {}),
          ...(tabId !== undefined && element.source === 'live-page' ? { tabId } : {}),
          ...(origin && element.source === 'live-page' ? { pageOrigin: origin } : {}),
        })),
      ];
      itemsRef.current = next;
      setItems(next);
      if (removed.length > 0) syncRemove(removed);
      if (accepted.length > 0) syncAdd(accepted.map((a) => a.element));
    },
    [syncAdd, syncRemove],
  );

  const addElements = useCallback(
    (elements: IncomingElement[]) => {
      applyCaptured(cleanIncoming(elements), 'append');
    },
    [applyCaptured],
  );

  const removeItem = useCallback(
    (captureId: string) => {
      const item = itemsRef.current.find((i) => i.element.captureId === captureId);
      if (!item) return;
      const next = itemsRef.current.filter((i) => i !== item);
      itemsRef.current = next;
      setItems(next);
      const tabId = pickingRef.current;
      if (tabId !== null && item.element.source === 'live-page')
        void unmarkElement(tabId, captureId);
      syncRemove([item]);
    },
    [syncRemove],
  );

  const clearAll = useCallback(() => {
    itemsRef.current = [];
    setItems([]);
    const tabId = pickingRef.current;
    if (tabId !== null) void clearMarks(tabId);
    enqueue(async () => {
      const id = inspectionIdRef.current;
      inspectionIdRef.current = null;
      if (id) await apiRequest(`/inspections/${id}`, null, { method: 'DELETE' });
      setSync(NOT_PAIRED);
    });
  }, [enqueue]);

  // ---- Tab context ------------------------------------------------------------------------
  const refreshTab = useCallback(async () => {
    const result = await getTabContext();
    if (result.ok) {
      setTab(result.data);
      setTabError(null);
    } else {
      setTab(null);
      setTabError(result.error.message);
    }
  }, []);

  useEffect(() => {
    void refreshTab();
    const refresh = (): void => {
      void refreshTab();
    };
    const onUpdated = (tabId: number, info: { status?: string }): void => {
      if (info.status === 'loading') {
        // Locators measured on this tab describe a page state that no longer exists.
        setItems((prev) => {
          if (!prev.some((i) => i.tabId === tabId && !i.stale)) return prev;
          const next = prev.map((i) => (i.tabId === tabId ? { ...i, stale: true } : i));
          itemsRef.current = next;
          return next;
        });
      }
      if (tabId === pickingRef.current && info.status === 'loading') {
        setPickingTabId(null);
        setNotice({
          kind: 'error',
          code: 'INSPECT_STOPPED',
          text: 'The page navigated or reloaded: inspection stopped.',
        });
      }
      if (info.status === 'complete' || info.status === 'loading') refresh();
    };
    // Toolbar-icon click (activeTab granted) announced by our own service worker only.
    const onSwEvent = (message: unknown, sender: chrome.runtime.MessageSender): boolean => {
      if (sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
      if (ServiceWorkerEventSchema.safeParse(message).success) refresh();
      return false;
    };
    chrome.runtime.onMessage.addListener(onSwEvent);
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    chrome.windows.onFocusChanged.addListener(refresh);
    return () => {
      chrome.runtime.onMessage.removeListener(onSwEvent);
      chrome.tabs.onActivated.removeListener(refresh);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
      chrome.windows.onFocusChanged.removeListener(refresh);
    };
  }, [refreshTab]);

  // ---- Events from the content script -------------------------------------------------------
  useEffect(() => {
    const listener = (message: unknown, sender: chrome.runtime.MessageSender): boolean => {
      // Only our own content script, and only from the tab being inspected.
      if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined) return false;
      if (sender.tab.id !== pickingRef.current) return false;
      const parsed = ContentEventSchema.safeParse(message);
      if (!parsed.success) return false;
      const event = parsed.data;
      if (event.type === 'ELEMENTS_CAPTURED') {
        const sets = new Map(event.locatorSets.map((set) => [set.captureId, set]));
        const incoming = event.elements.map((element) => {
          const locators = sets.get(element.captureId);
          return locators ? { element, locators } : { element };
        });
        applyCaptured(cleanIncoming(incoming), event.mode, sender.tab.id);
        setNotice({ kind: 'idle' });
      } else {
        setPickingTabId(null);
        setNotice({
          kind: 'success',
          text:
            event.reason === 'escape'
              ? 'Inspection stopped (Esc).'
              : 'Inspection stopped: page closed.',
        });
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [applyCaptured]);

  // ---- Start / stop -----------------------------------------------------------------------
  const start = useCallback(async () => {
    if (!tab?.inspectable || !tab.origin) {
      setNotice({
        kind: 'error',
        code: 'INSPECT_PAGE_NOT_ACCESSIBLE',
        text: tab?.reason ?? tabError ?? 'No inspectable page.',
      });
      return;
    }
    if (!tab.hostPermissionGranted) {
      // Must be the first await in the click handler so Chrome sees the user gesture.
      const granted = await chrome.permissions
        .request({ origins: [originPattern(tab.origin)] })
        .catch(() => false);
      if (!granted) {
        setNotice({
          kind: 'error',
          code: 'INSPECT_PERMISSION_REQUIRED',
          text: `Site access for ${tab.origin} was not granted. Allow it to inspect this site.`,
        });
        return;
      }
    }
    const result = await startInspection(tab.tabId);
    if (result.ok) {
      pickingRef.current = tab.tabId; // accept events immediately, before the next render
      setPickingTabId(tab.tabId);
      setNotice({
        kind: 'success',
        text: 'Inspecting: click an element on the page (Esc to stop).',
      });
    } else {
      setNotice({ kind: 'error', code: result.error.code, text: result.error.message });
    }
  }, [tab, tabError]);

  const stop = useCallback(async () => {
    const tabId = pickingRef.current;
    setPickingTabId(null);
    if (tabId !== null) await stopInspection(tabId);
    setNotice({ kind: 'success', text: 'Inspection stopped.' });
  }, []);

  // ---- Locator re-validation and testing ------------------------------------------------------
  const revalidate = useCallback(async (captureId: string) => {
    const item = itemsRef.current.find((i) => i.element.captureId === captureId);
    if (item?.element.source !== 'live-page' || item.tabId === undefined) {
      setNotice({
        kind: 'error',
        code: 'INSPECT_PAGE_NOT_ACCESSIBLE',
        text: 'Only elements captured from a live page can be re-validated.',
      });
      return;
    }
    const candidates = (item.locators?.candidates ?? [])
      .filter((c) => c.scope === 'document' && c.uniqueness === 'unique')
      .slice(0, LOCATOR_LIMITS.maxLocatorsPerRequest)
      .map((c) => ({ strategy: c.strategy, expression: c.expression }));
    setNotice({ kind: 'busy' });
    const result = await revalidateLocators(item.tabId, captureId, candidates, {
      tagName: item.element.tagName,
      attributes: item.element.attributes,
    });
    if (!result.ok) {
      setNotice({ kind: 'error', code: result.error.code, text: result.error.message });
      return;
    }
    const data = result.data;
    const at = new Date().toISOString();
    const update = (patch: (i: SelectedItem) => SelectedItem): void => {
      const next = itemsRef.current.map((i) => (i.element.captureId === captureId ? patch(i) : i));
      itemsRef.current = next;
      setItems(next);
    };
    if (!data.found) {
      update((i) => ({ ...i, stale: true, revalidation: { at, stale: true } }));
      setNotice({ kind: 'error', code: 'INSPECT_ELEMENT_NOT_FOUND', text: data.reason });
      return;
    }
    const locators = sanitizeLocatorSet(data.locators);
    update((i) => {
      const rest: SelectedItem = { ...i };
      delete rest.stale;
      return {
        ...rest,
        ...(locators ? { locators } : {}),
        revalidation: {
          at,
          stale: data.stale,
          ...(data.foundBy ? { foundBy: data.foundBy } : {}),
          ...(data.fingerprintMatch !== undefined
            ? { fingerprintMatch: data.fingerprintMatch }
            : {}),
        },
      };
    });
    setNotice({
      kind: 'success',
      text: data.stale
        ? 'Page changed since capture: element re-found by locator (identity not verifiable).'
        : 'Re-validated against the current page.',
    });
  }, []);

  const runTest = useCallback(
    async (
      locator: LocatorInput,
      captureId?: string,
    ): Promise<MessageResult<LocatorTestResult>> => {
      const target = captureId
        ? itemsRef.current.find((i) => i.element.captureId === captureId)
        : undefined;
      const tabId = target?.tabId ?? tab?.tabId;
      if (tabId === undefined || (!target && !tab?.hostPermissionGranted)) {
        return {
          ok: false,
          error: {
            code: 'INSPECT_PERMISSION_REQUIRED',
            message: 'Open the page and grant site access (click Inspect once) before testing.',
          },
        };
      }
      return testLocator(tabId, locator, captureId);
    },
    [tab],
  );

  const clearTest = useCallback(() => {
    const tabId = tab?.tabId;
    if (tabId !== undefined) void clearTestHighlights(tabId);
  }, [tab]);

  return {
    tab,
    tabError,
    picking: pickingTabId !== null,
    items,
    sync,
    notice,
    start,
    stop,
    removeItem,
    clearAll,
    addElements,
    refreshTab,
    revalidate,
    testLocator: runTest,
    clearTest,
  };
}
