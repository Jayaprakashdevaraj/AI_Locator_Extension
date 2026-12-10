import { useEffect, useState } from 'react';

const KEY = 'companionToken';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The companion bearer token is kept in chrome.storage.SESSION:
 * - in memory only (never written to disk), cleared when the browser closes;
 * - accessible to trusted extension pages only (not to content scripts running in web pages).
 * It is never sent anywhere except the loopback companion.
 */
export function isValidToken(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

export async function getToken(): Promise<string | null> {
  const stored: unknown = (await chrome.storage.session.get(KEY))[KEY];
  return typeof stored === 'string' && isValidToken(stored) ? stored : null;
}

export async function saveToken(token: string): Promise<void> {
  if (!isValidToken(token)) throw new Error('Token format is invalid');
  await chrome.storage.session.set({ [KEY]: token });
}

export async function clearToken(): Promise<void> {
  await chrome.storage.session.remove(KEY);
}

/** Reactive "is a token stored?" flag (never exposes the token to rendering code). */
export function useHasToken(): boolean {
  const [hasToken, setHasToken] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = (): void => {
      void getToken().then((t) => {
        if (alive) setHasToken(t !== null);
      });
    };
    refresh();
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ): void => {
      if (area === 'session' && KEY in changes) refresh();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);
  return hasToken;
}
