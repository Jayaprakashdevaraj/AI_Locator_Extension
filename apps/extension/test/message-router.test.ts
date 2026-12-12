import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION } from '@ai-locator/shared';
import { routeMessage, type RouterDeps } from '../src/background/message-router';

const RUNTIME_ID = 'a'.repeat(32);
const SIDE_PANEL_URL = `chrome-extension://${RUNTIME_ID}/sidepanel.html`;
const trustedSender = { id: RUNTIME_ID, url: SIDE_PANEL_URL };

function makeDeps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    runtimeId: RUNTIME_ID,
    sidePanelUrl: SIDE_PANEL_URL,
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    getActiveTab: vi.fn(() =>
      Promise.resolve({ id: 7, url: 'https://app.example.com:8443/login?x=1' }),
    ),
    hasHostPermission: vi.fn(() => Promise.resolve(true)),
    injectContentScript: vi.fn(() => Promise.resolve()),
    sendToContent: vi.fn((_tabId: number, message: { type: string }) =>
      Promise.resolve(
        message.type === 'CONTENT_PING'
          ? { ok: true, data: { ready: true, documentReadyState: 'complete', isTopFrame: true } }
          : { ok: true, data: { active: message.type === 'PICKER_START' } },
      ),
    ),
    ...overrides,
  };
}

const errorCode = (result: Awaited<ReturnType<typeof routeMessage>>): string | undefined =>
  result.ok ? undefined : result.error.code;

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
    expect(errorCode(result)).toBe('SECURITY_UNTRUSTED_SENDER');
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
  it.each([
    null,
    'SW_PING',
    { type: 'EVAL' },
    { type: 'SW_PING', extra: true },
    { type: 'START_INSPECTION' },
    { type: 'START_INSPECTION', tabId: -1 },
    { type: 'START_INSPECTION', tabId: '7' },
    { type: 'UNMARK_ELEMENT', tabId: 7, captureId: 'not-a-uuid' },
  ])('rejects %o', async (message) => {
    expect(errorCode(await routeMessage(message, trustedSender, makeDeps()))).toBe(
      'VALIDATION_INVALID_MESSAGE',
    );
  });
});

describe('SW_PING', () => {
  it('returns the contract version and timestamp', async () => {
    const result = await routeMessage({ type: 'SW_PING' }, trustedSender, makeDeps());
    expect(result).toEqual({
      ok: true,
      data: { contractVersion: CONTRACT_VERSION, timestamp: '2026-01-01T00:00:00.000Z' },
    });
  });
});

describe('GET_TAB_CONTEXT', () => {
  it('returns origin only (no path/query) and checks a port-less permission pattern', async () => {
    const deps = makeDeps();
    const result = await routeMessage({ type: 'GET_TAB_CONTEXT' }, trustedSender, deps);
    expect(result).toEqual({
      ok: true,
      data: {
        tabId: 7,
        origin: 'https://app.example.com:8443',
        hostPermissionGranted: true,
        inspectable: true,
      },
    });
    expect(deps.hasHostPermission).toHaveBeenCalledWith('https://app.example.com/*');
  });

  it.each([
    ['chrome://settings', /cannot be inspected/],
    ['https://chromewebstore.google.com/detail/x', /cannot be inspected/],
    [undefined, /toolbar icon/],
  ])('marks %s as not inspectable', async (url, reason) => {
    const deps = makeDeps({
      getActiveTab: () => Promise.resolve(url ? { id: 3, url } : { id: 3 }),
    });
    const result = await routeMessage({ type: 'GET_TAB_CONTEXT' }, trustedSender, deps);
    expect(result.ok && result.data).toMatchObject({
      inspectable: false,
      origin: null,
      hostPermissionGranted: false,
    });
    expect(result.ok && 'reason' in result.data ? result.data.reason : '').toMatch(reason);
  });
});

describe('inspection commands', () => {
  it('START_INSPECTION injects the agent then starts the picker', async () => {
    const deps = makeDeps();
    const result = await routeMessage({ type: 'START_INSPECTION', tabId: 7 }, trustedSender, deps);
    expect(deps.injectContentScript).toHaveBeenCalledWith(7);
    expect(deps.sendToContent).toHaveBeenCalledWith(7, { type: 'PICKER_START' });
    expect(result).toEqual({ ok: true, data: { active: true } });
  });

  it('STOP / UNMARK / CLEAR do not inject', async () => {
    const deps = makeDeps();
    const captureId = randomUUID();
    await routeMessage({ type: 'STOP_INSPECTION', tabId: 7 }, trustedSender, deps);
    await routeMessage({ type: 'UNMARK_ELEMENT', tabId: 7, captureId }, trustedSender, deps);
    await routeMessage({ type: 'CLEAR_MARKS', tabId: 7 }, trustedSender, deps);
    expect(deps.injectContentScript).not.toHaveBeenCalled();
    expect(deps.sendToContent).toHaveBeenCalledWith(7, { type: 'PICKER_UNMARK', captureId });
  });

  it('reports inaccessible pages', async () => {
    const deps = makeDeps({ injectContentScript: () => Promise.reject(new Error('denied')) });
    expect(
      errorCode(await routeMessage({ type: 'START_INSPECTION', tabId: 7 }, trustedSender, deps)),
    ).toBe('INSPECT_PAGE_NOT_ACCESSIBLE');
  });

  it('reports an unresponsive agent', async () => {
    const deps = makeDeps({ sendToContent: () => Promise.reject(new Error('no receiver')) });
    expect(
      errorCode(await routeMessage({ type: 'STOP_INSPECTION', tabId: 7 }, trustedSender, deps)),
    ).toBe('INSPECT_CONTENT_SCRIPT_UNAVAILABLE');
  });

  it('rejects a tampered agent reply', async () => {
    const deps = makeDeps({
      sendToContent: () => Promise.resolve({ ok: true, data: { active: 'yes', x: '<script>' } }),
    });
    expect(
      errorCode(await routeMessage({ type: 'START_INSPECTION', tabId: 7 }, trustedSender, deps)),
    ).toBe('VALIDATION_INVALID_MESSAGE');
  });
});

describe('PAGE_CONNECTION_CHECK', () => {
  it('pings the agent in the active tab', async () => {
    const result = await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, makeDeps());
    expect(result.ok).toBe(true);
  });

  it('reports a missing active tab', async () => {
    const deps = makeDeps({ getActiveTab: () => Promise.resolve(undefined) });
    expect(
      errorCode(await routeMessage({ type: 'PAGE_CONNECTION_CHECK' }, trustedSender, deps)),
    ).toBe('INSPECT_NO_ACTIVE_TAB');
  });
});

describe('locator commands (Phase 2)', () => {
  const captureId = randomUUID();
  const previous = { tagName: 'button', attributes: { id: 'loginBtn' } };
  const evaluation = {
    strategy: 'css',
    expression: '#loginBtn',
    syntaxValid: true,
    matchCount: 1,
    uniqueness: 'unique',
    intendedElement: 'verified',
    validation: 'intended-element-verified',
  };

  it('REVALIDATE_LOCATORS injects the agent and forwards a validated command', async () => {
    const sendToContent = vi.fn(() =>
      Promise.resolve({ ok: true, data: { found: false, stale: true, reason: 'gone' } }),
    );
    const deps = makeDeps({ sendToContent });
    const result = await routeMessage(
      {
        type: 'REVALIDATE_LOCATORS',
        tabId: 7,
        captureId,
        candidates: [{ strategy: 'id', expression: 'loginBtn' }],
        previous,
      },
      trustedSender,
      deps,
    );
    expect(result).toEqual({ ok: true, data: { found: false, stale: true, reason: 'gone' } });
    expect(deps.injectContentScript).toHaveBeenCalledWith(7);
    expect(sendToContent).toHaveBeenCalledWith(7, {
      type: 'LOCATORS_REVALIDATE',
      captureId,
      candidates: [{ strategy: 'id', expression: 'loginBtn' }],
      previous,
    });
  });

  it('TEST_LOCATOR forwards the locator and validates the reply', async () => {
    const sendToContent = vi.fn(() =>
      Promise.resolve({ ok: true, data: { evaluation, highlighted: 1 } }),
    );
    const result = await routeMessage(
      { type: 'TEST_LOCATOR', tabId: 7, locator: { strategy: 'css', expression: '#loginBtn' } },
      trustedSender,
      makeDeps({ sendToContent }),
    );
    expect(result.ok).toBe(true);
    expect(sendToContent).toHaveBeenCalledWith(7, {
      type: 'LOCATOR_TEST',
      locator: { strategy: 'css', expression: '#loginBtn' },
    });
  });

  it('CLEAR_TEST_HIGHLIGHTS does not inject', async () => {
    const deps = makeDeps();
    const result = await routeMessage(
      { type: 'CLEAR_TEST_HIGHLIGHTS', tabId: 7 },
      trustedSender,
      deps,
    );
    expect(result.ok).toBe(true);
    expect(deps.injectContentScript).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'TEST_LOCATOR', tabId: 7, locator: { strategy: 'javascript', expression: 'alert(1)' } },
    { type: 'TEST_LOCATOR', tabId: 7, locator: { strategy: 'css', expression: 'a'.repeat(501) } },
    { type: 'TEST_LOCATOR', tabId: 7, locator: { strategy: 'css', expression: '' } },
    {
      type: 'REVALIDATE_LOCATORS',
      tabId: 7,
      captureId,
      candidates: Array.from({ length: 51 }, () => ({ strategy: 'id', expression: 'x' })),
      previous,
    },
    {
      type: 'REVALIDATE_LOCATORS',
      tabId: 7,
      captureId,
      candidates: [],
      previous: { tagName: '<script>', attributes: {} },
    },
  ])('rejects malformed locator command %#', async (message) => {
    expect(errorCode(await routeMessage(message, trustedSender, makeDeps()))).toBe(
      'VALIDATION_INVALID_MESSAGE',
    );
  });

  it('rejects a tampered revalidation reply from the page', async () => {
    const sendToContent = vi.fn(() =>
      Promise.resolve({ ok: true, data: { found: true, stale: false, locators: { evil: true } } }),
    );
    const result = await routeMessage(
      { type: 'REVALIDATE_LOCATORS', tabId: 7, captureId, candidates: [], previous },
      trustedSender,
      makeDeps({ sendToContent }),
    );
    expect(errorCode(result)).toBe('VALIDATION_INVALID_MESSAGE');
  });
});
