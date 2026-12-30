import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  CONTRACT_VERSION,
  DEFAULT_SETTINGS,
  SettingsResponseSchema,
  SystemInfoResponseSchema,
} from '@ai-locator/shared';
import { authHeaders, createTestApp, HOST, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(async () => {
  await ctx.close();
});

const jsonHeaders = { ...authHeaders, 'content-type': 'application/json' };
const validSettings = {
  ...DEFAULT_SETTINGS,
  defaults: { language: 'java', framework: 'selenium', bdd: true },
  llm: {
    ...DEFAULT_SETTINGS.llm,
    primaryProvider: 'claude',
    secondaryProvider: 'openai',
    costPreference: 'quality',
  },
};

describe('GET /api/v1/health', () => {
  it('is public and minimal', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { host: HOST },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });
});

describe('GET /api/v1/system/info', () => {
  it('returns version information matching the contract', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/system/info',
      headers: authHeaders,
    });
    expect(res.statusCode).toBe(200);
    const body = SystemInfoResponseSchema.parse(res.json());
    expect(body.contractVersion).toBe(CONTRACT_VERSION);
  });
});

describe('settings', () => {
  it('returns defaults with revision 0 before any update', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: authHeaders,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe('"0"');
    const body = SettingsResponseSchema.parse(res.json());
    expect(body.revision).toBe(0);
    expect(body.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('persists a valid update and increments the revision', async () => {
    const put = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: jsonHeaders,
      payload: validSettings,
    });
    expect(put.statusCode).toBe(200);
    expect(put.headers.etag).toBe('"1"');

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: authHeaders,
    });
    const body = SettingsResponseSchema.parse(get.json());
    expect(body.revision).toBe(1);
    expect(body.settings.llm.primaryProvider).toBe('claude');

    const onDisk = JSON.parse(await readFile(join(ctx.dataDir, 'settings.json'), 'utf8')) as {
      revision: number;
    };
    expect(onDisk.revision).toBe(1);
  });

  it('rejects unknown fields (e.g. an API key) with field-level details', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: jsonHeaders,
      payload: { ...validSettings, apiKey: 'sk-test' },
    });
    expect(res.statusCode).toBe(400);
    const body = ApiErrorResponseSchema.parse(res.json());
    expect(body.error.code).toBe('VALIDATION_INVALID_REQUEST');
    expect(body.error.details?.length).toBeGreaterThan(0);
    expect(res.body).not.toContain('sk-test');
  });

  it('rejects invalid enum values', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: jsonHeaders,
      payload: {
        ...validSettings,
        defaults: { language: 'cobol', framework: 'selenium', bdd: true },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects malformed JSON without leaking parser internals', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: jsonHeaders,
      payload: '{ "defaults": ',
    });
    expect(res.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(res.json()).error.message).toBe('Malformed request');
  });

  it('rejects non-JSON content types', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: { ...authHeaders, 'content-type': 'text/plain' },
      payload: 'hello',
    });
    expect(res.statusCode).toBe(415);
  });

  it('rejects bodies over 1 MB', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: jsonHeaders,
      payload: JSON.stringify({ padding: 'x'.repeat(1024 * 1024 + 10) }),
    });
    expect(res.statusCode).toBe(413);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe(
      'VALIDATION_PAYLOAD_TOO_LARGE',
    );
  });

  it('enforces If-Match optimistic concurrency', async () => {
    const ok = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: { ...jsonHeaders, 'if-match': '"0"' },
      payload: validSettings,
    });
    expect(ok.statusCode).toBe(200);

    const stale = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: { ...jsonHeaders, 'if-match': '"0"' },
      payload: validSettings,
    });
    expect(stale.statusCode).toBe(412);
    expect(ApiErrorResponseSchema.parse(stale.json()).error.code).toBe(
      'VALIDATION_PRECONDITION_FAILED',
    );

    const malformed = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: { ...jsonHeaders, 'if-match': 'abc' },
      payload: validSettings,
    });
    expect(malformed.statusCode).toBe(400);
  });
});
