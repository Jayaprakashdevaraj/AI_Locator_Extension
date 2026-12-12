import '../shared/zod-config';
import type { ServiceWorkerEvent } from '@ai-locator/shared';
import { CONTENT_SCRIPT_FILE, SIDE_PANEL_PATH } from '../shared/constants';
import { routeMessage, type RouterDeps } from './message-router';

const deps: RouterDeps = {
  runtimeId: chrome.runtime.id,
  sidePanelUrl: chrome.runtime.getURL(SIDE_PANEL_PATH),
  now: () => new Date(),
  getActiveTab: async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) return undefined;
    return tab.url ? { id: tab.id, url: tab.url } : { id: tab.id };
  },
  hasHostPermission: (pattern) => chrome.permissions.contains({ origins: [pattern] }),
  injectContentScript: async (tabId) => {
    // Top frame only; nested frames are handled in Phase 6.
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_FILE] });
  },
  sendToContent: (tabId, message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 }),
};

// We open the panel ourselves from action.onClicked instead of `openPanelOnActionClick`:
// the click then reliably grants `activeTab` for the current tab on every click (even when the
// panel is already open), which lets the panel read the tab URL and request per-site access.
function useManualSidePanelOpening(): void {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {
    // Non-fatal: onClicked below still opens the panel.
  });
}

chrome.runtime.onInstalled.addListener(useManualSidePanelOpening);
chrome.runtime.onStartup.addListener(useManualSidePanelOpening);

chrome.action.onClicked.addListener((tab) => {
  // sidePanel.open must run synchronously inside the user gesture: no awaits before it.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
    // Non-fatal: the panel may already be open or the window may be closing.
  });
  const event: ServiceWorkerEvent = { type: 'TAB_ACCESS_CHANGED' };
  chrome.runtime.sendMessage(event).catch(() => {
    // No listener yet (panel still loading): the panel refreshes on mount anyway.
  });
});

// External messages (other extensions / web pages) are never accepted: no onMessageExternal
// listener is registered and `externally_connectable` is not declared in the manifest.
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Content-script events are addressed to the side panel, not to the service worker.
  if (sender.tab !== undefined) return false;
  routeMessage(message, sender, deps).then(sendResponse, () => {
    sendResponse({
      ok: false,
      error: { code: 'SYSTEM_INTERNAL_ERROR', message: 'Unexpected service worker error' },
    });
  });
  return true; // keep the channel open for the async response
});
