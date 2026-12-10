import '../shared/zod-config';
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

function enableSidePanelOnActionClick(): void {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
    // Non-fatal: the user can still open the panel from the browser's side panel menu.
  });
}

chrome.runtime.onInstalled.addListener(enableSidePanelOnActionClick);
chrome.runtime.onStartup.addListener(enableSidePanelOnActionClick);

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
