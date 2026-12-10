import { describe, expect, it, vi } from 'vitest';
import { routeMessage, type RouterDeps } from '../src/background/message-router';

const RUNTIME_ID = 'a'.repeat(32);
const SIDE_PANEL_URL = `chrome-extension://${RUNTIME_ID}/sidepanel.html`;
const trustedSender = { id: RUNTIME_ID, url: SIDE_PANEL_URL };

function makeDeps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    runtimeId: RUNTIME_ID,
    sidePanelUrl: SIDE_PANEL_URL,
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    getActiveTabId: vi.fn(() => Promise.resolve(7)),
    injectContentScript: vi.fn(() => Promise.resolve()),
    sendToContent: vi.fn(() =>
      Promise.resolve({
        ok: true,
        data: { ready: true, documentReadyState: 'complete', isTopFrame: true },
      }),
    ),
    ...overrides,
  };
}

describe('sender trust', () => {
  it.each([
    ['another extension', { id: 'b'.repeat(32), url: SIDE_PANEL_URL }],
    ['a content script (has tab)', { id: RUNTIME_ID, url: 'https://evil.example/', tab: {} }],
    [
      'an unexpected extension page',
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/other.html` },
    ],
    ['missing url', { id: RUNTIME_ID }],
  ])('rejects %s', async (_label, sender) => {
    const result = await routeMessage({ type: 'SW_PING' }, sender, makeDeps());
    expect(result).toEqual({
      ok: false,
      error: { code: 'SECURITY_UNTRUSTED_SENDER', message: expect.any(String) as string },
    });
  });

  it('accepts the side panel (ignoring query/hash)', async () => {
    const result = await routeMessage(
      { type: 'SW_PING' },
      { id: RUNTIME_ID, url: `${SIDE_PANEL_URL}?x=1#y` },
      makeDeps(),
    );
    expect(result.ok).toBe(true);
  });
});

describe('message validation', () => {
  it.each([null, 'SW_PING', { type: 'EVAL' }, { type: 'SW_PING', extra: true }])(
    'rejects %o',
    async (message) => {
      const result = await routeMessage(message, trustedSender, makeDeps());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('VALIDATION_INVALID_MESSAGE');
    },
  );
});

describe('SW_PING', () => {
  it('returns the contract version and timestamp', async () => {
    const result = await routeMessage({ type: 'SW_PING' }, trustedSender, makeDeps());
    expect(result).toEqual({
      ok: true,
      data: { contractVersion: '1.0.0', timestamp: '2026-01-01T00:00:00.000Z' },
    });
  });
});

describe('PAGE_CONNECTION_CHECK', () => {
  it('injects the agent and returns its validated reply', async () => {
    const deps = makeDeps();
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps);
    expect(deps.injectContentScript).toHaveBeenCalledWith(7);
    expect(deps.sendToContent).toHaveBeenCalledWith(7, { type: 'CONTENT_PING' });
    expect(result.ok).toBe(true);
  });

  it('reports a missing active tab', async () => {
    const deps = makeDeps({ getActiveTabId: () => Promise.resolve(undefined) });
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps);
    expect(!result.ok && result.error.code).toBe('INSPECT_NO_ACTIVE_TAB');
  });

  it('reports inaccessible pages (e.g. chrome://)', async () => {
    const deps = makeDeps({ injectContentScript: () => Promise.reject(new Error('denied')) });
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps);
    expect(!result.ok && result.error.code).toBe('INSPECT_PAGE_NOT_ACCESSIBLE');
  });

  it('reports an unresponsive agent', async () => {
    const deps = makeDeps({ sendToContent: () => Promise.reject(new Error('no receiver')) });
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps);
    expect(!result.ok && result.error.code).toBe('INSPECT_CONTENT_SCRIPT_UNAVAILABLE');
  });

  it('rejects a tampered/invalid agent reply', async () => {
    const deps = makeDeps({
      sendToContent: () =>
        Promise.resolve({ ok: true, data: { ready: true, injected: '<script>' } }),
    });
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps);
    expect(!result.ok && result.error.code).toBe('VALIDATION_INVALID_MESSAGE');
  });
});
