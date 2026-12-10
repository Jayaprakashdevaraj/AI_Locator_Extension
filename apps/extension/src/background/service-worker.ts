import '../shared/zod-config';
import { CONTENT_SCRIPT_FILE, SIDE_PANEL_PATH } from '../shared/constants';
import { routeMessage, type RouterDeps } from './message-router';

const deps: RouterDeps = {
  runtimeId: chrome.runtime.id,
  sidePanelUrl: chrome.runtime.getURL(SIDE_PANEL_PATH),
  now: () => new Date(),
  getActiveTabId: async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.id;
  },
  injectContentScript: async (tabId) => {
    // Top frame only in Phase 0; frames are handled in later phases.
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
  routeMessage(message, sender, deps).then(sendResponse, () => {
    sendResponse({
      ok: false,
      error: { code: 'SYSTEM_INTERNAL_ERROR', message: 'Unexpected service worker error' },
    });
  });
  return true; // keep the channel open for the async response
});
