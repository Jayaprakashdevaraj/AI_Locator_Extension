import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AddElementsResponseSchema,
  CapturedElementSchema,
  ContentEventSchema,
  INSPECTION_LIMITS,
  InspectionSchema,
  sanitizeCapturedElement,
  type CapturedElement,
  type TabContextData,
} from '@ai-locator/shared';
import { originPattern } from '../../shared/origin';
import type { Status } from '../components/StatusLine';
import { apiRequest } from '../lib/companion-client';
import {
  clearMarks,
  getTabContext,
  startInspection,
  stopInspection,
  unmarkElement,
} from '../lib/messaging';

export interface SelectedItem {
  element: CapturedElement;
  /** Id assigned by the companion once synced. */
  elementId?: string;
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

/** Re-validates and re-redacts elements that crossed a trust boundary. */
function cleanElements(elements: readonly CapturedElement[]): CapturedElement[] {
  return elements
    .map((e) => sanitizeCapturedElement(e))
    .filter((e) => CapturedElementSchema.safeParse(e).success);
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
  addElements: (elements: CapturedElement[]) => void;
  refreshTab: () => Promise<void>;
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
    (incoming: CapturedElement[], mode: 'replace' | 'append') => {
      const current = itemsRef.current;
      const removed =
        mode === 'replace' ? current.filter((i) => i.element.source === 'live-page') : [];
      const kept =
        mode === 'replace' ? current.filter((i) => i.element.source !== 'live-page') : current;
      const seen = new Set(kept.map((i) => localKey(i.element)));
      const added = incoming.filter((e) => {
        const key = localKey(e);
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
      const next = [...kept, ...accepted.map((element) => ({ element }))];
      itemsRef.current = next;
      setItems(next);
      if (removed.length > 0) syncRemove(removed);
      if (accepted.length > 0) syncAdd(accepted);
    },
    [syncAdd, syncRemove],
  );

  const addElements = useCallback(
    (elements: CapturedElement[]) => {
      applyCaptured(cleanElements(elements), 'append');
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
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    chrome.windows.onFocusChanged.addListener(refresh);
    return () => {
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
        applyCaptured(cleanElements(event.elements), event.mode);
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
  };
}
