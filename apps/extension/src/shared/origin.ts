/** Permission match pattern for an origin. Match patterns cannot carry a port. */
export function originPattern(origin: string): string {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
}

/** Returns the http(s) origin of a URL the extension may inspect, otherwise null. */
export function inspectableOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // The Chrome Web Store blocks all extension scripting.
    if (url.hostname === 'chromewebstore.google.com' || url.hostname === 'chrome.google.com')
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
