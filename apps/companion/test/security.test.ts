import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorResponseSchema } from '@ai-locator/shared';
import { authHeaders, createTestApp, EXT_ORIGIN, HOST, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(async () => {
  await ctx.close();
});

function errorCode(body: string): string {
  return ApiErrorResponseSchema.parse(JSON.parse(body)).error.code;
}

describe('host guard (DNS rebinding defence)', () => {
  it('rejects a foreign Host header even on public routes', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: 'evil.example:47615' },
    });
    expect(res.statusCode).toBe(403);
    expect(errorCode(res.body)).toBe('SECURITY_FORBIDDEN_HOST');
  });

  it('accepts localhost and 127.0.0.1', async () => {
    for (const host of [HOST, 'localhost:47615']) {
      const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/health', headers: { host } });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe('origin guard', () => {
  it('rejects a website origin', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: HOST, origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(errorCode(res.body)).toBe('SECURITY_FORBIDDEN_ORIGIN');
  });

  it('allows the configured extension origin and returns CORS headers', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: HOST, origin: EXT_ORIGIN },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(EXT_ORIGIN);
  });
});

describe('POST /system/handshake (pairing check)', () => {
  it('succeeds for the allowed extension origin with a valid token', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/system/handshake',
      headers: { ...authHeaders, origin: EXT_ORIGIN },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ name: 'ai-locator-companion' });
  });

  it('rejects an extension origin that is not in the allow-list', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/system/handshake',
      headers: { ...authHeaders, origin: `chrome-extension://${'b'.repeat(32)}` },
    });
    expect(res.statusCode).toBe(403);
    expect(errorCode(res.body)).toBe('SECURITY_FORBIDDEN_ORIGIN');
  });

  it('requires a token', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/system/handshake',
      headers: { host: HOST, origin: EXT_ORIGIN },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a request body', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/system/handshake',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      payload: JSON.stringify({ a: 1 }),
    });
    expect(res.statusCode).toBe(413);
  });
});

describe('bearer authentication', () => {
  it('requires a token on protected routes', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/info',
      headers: { host: HOST },
    });
    expect(res.statusCode).toBe(401);
    expect(errorCode(res.body)).toBe('SECURITY_UNAUTHORIZED');
  });

  it('rejects a wrong token', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/info',
      headers: { host: HOST, authorization: `Bearer ${'B'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a non-Bearer scheme', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/info',
      headers: { host: HOST, authorization: `Basic ${'A'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('does not reveal unknown routes to unauthenticated callers', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/nope',
      headers: { host: HOST },
    });
    expect(res.statusCode).toBe(401);
  });

  it('authenticates before parsing the body', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: '{ not json',
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('response hardening', () => {
  it('sets security headers, no-store and a server-generated request id', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/info',
      headers: { ...authHeaders, 'x-request-id': 'attacker-controlled' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-request-id']).not.toBe('attacker-controlled');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 404 with the error envelope for unknown authenticated routes', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/nope', headers: authHeaders });
    expect(res.statusCode).toBe(404);
    expect(errorCode(res.body)).toBe('SYSTEM_NOT_FOUND');
  });
});

describe('rate limiting', () => {
  it('returns 429 after the configured limit', async () => {
    await ctx.close();
    ctx = await createTestApp({ rateLimitMax: 2 });
    const send = () =>
      ctx.app.inject({ method: 'GET', url: '/api/v1/health', headers: { host: HOST } });
    await send();
    await send();
    const res = await send();
    expect(res.statusCode).toBe(429);
    expect(errorCode(res.body)).toBe('SECURITY_RATE_LIMITED');
  });
});
