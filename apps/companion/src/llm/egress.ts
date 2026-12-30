/**
 * Egress allow-list (threat model: "provider fallback sending data to a different destination").
 * Each SDK client gets a fetch that can reach exactly one HTTPS host. A redirect or a changed
 * base URL to any other destination fails before a connection is made.
 */
export class EgressBlockedError extends Error {
  constructor(readonly host: string) {
    super('Outbound request blocked by the egress allow-list');
    this.name = 'EgressBlockedError';
  }
}

function urlOf(input: Parameters<typeof fetch>[0]): URL {
  if (typeof input === 'string') return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

export function createGuardedFetch(
  allowedHost: string,
  baseFetch: typeof fetch = globalThis.fetch,
): typeof fetch {
  const guarded = (async (input, init) => {
    const url = urlOf(input);
    if (url.protocol !== 'https:' || url.hostname !== allowedHost || url.port !== '') {
      throw new EgressBlockedError(url.hostname);
    }
    // Never follow redirects: a 3xx could point anywhere.
    return baseFetch(input, { ...init, redirect: 'error' });
  }) as typeof fetch;
  return guarded;
}
