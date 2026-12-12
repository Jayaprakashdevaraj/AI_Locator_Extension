import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  LibraryEntrySchema,
  LibraryExportSchema,
  LibraryImportResponseSchema,
  LibraryListResponseSchema,
} from '@ai-locator/shared';
import { authHeaders, createTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(async () => {
  await ctx.close();
});

const jsonHeaders = { ...authHeaders, 'content-type': 'application/json' };
const BASE = '/api/v1/library';

const ENTRY = {
  name: 'Login button',
  group: 'Login page',
  description: 'Primary submit button',
  strategy: 'id',
  expression: 'loginBtn',
  score: 98,
  validation: {
    state: 'intended-element-verified',
    matchCount: 1,
    uniqueness: 'unique',
    intendedElement: 'verified',
    checkedAt: '2026-12-12T00:00:00.000Z',
    context: 'live-page',
    pageOrigin: 'http://127.0.0.1:8080',
  },
  stability: { estimate: 'high', snapshots: 1, dynamicAttributeRisk: 'low' },
};

function code(body: string): string {
  return ApiErrorResponseSchema.parse(JSON.parse(body)).error.code;
}

async function create(payload: unknown = ENTRY) {
  return ctx.app.inject({
    method: 'POST',
    url: `${BASE}/locators`,
    headers: jsonHeaders,
    payload: payload as Record<string, unknown>,
  });
}

describe('library CRUD', () => {
  it('creates, reads, lists, updates and deletes an entry', async () => {
    const created = await create();
    expect(created.statusCode).toBe(201);
    expect(created.headers.etag).toBe('"1"');
    const entry = LibraryEntrySchema.parse(created.json());
    expect(created.headers.location).toBe(`${BASE}/locators/${entry.id}`);

    const read = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/locators/${entry.id}`,
      headers: authHeaders,
    });
    expect(read.statusCode).toBe(200);
    expect(LibraryEntrySchema.parse(read.json()).expression).toBe('loginBtn');

    const list = LibraryListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${BASE}/locators?q=login`,
          headers: authHeaders,
        })
      ).json(),
    );
    expect(list.total).toBe(1);
    expect(list.groups).toEqual(['Login page']);
    expect('history' in list.items[0]!).toBe(false);

    const updated = await ctx.app.inject({
      method: 'PUT',
      url: `${BASE}/locators/${entry.id}`,
      headers: { ...jsonHeaders, 'if-match': '"1"' },
      payload: { ...ENTRY, name: 'Sign-in button' },
    });
    expect(updated.statusCode).toBe(200);
    const v2 = LibraryEntrySchema.parse(updated.json());
    expect(v2.revision).toBe(2);
    expect(v2.validation?.state).toBe('intended-element-verified');
    expect(v2.history[0]).toMatchObject({ revision: 1, entry: { name: 'Login button' } });

    const deleted = await ctx.app.inject({
      method: 'DELETE',
      url: `${BASE}/locators/${entry.id}`,
      headers: authHeaders,
    });
    expect(deleted.statusCode).toBe(204);
    const gone = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/locators/${entry.id}`,
      headers: authHeaders,
    });
    expect(gone.statusCode).toBe(404);
    expect(code(gone.body)).toBe('LIBRARY_ENTRY_NOT_FOUND');
  });

  it('persists entries across restarts', async () => {
    await create();
    const raw = JSON.parse(await readFile(join(ctx.dataDir, 'locator-library.json'), 'utf8')) as {
      entries: unknown[];
    };
    expect(raw.entries).toHaveLength(1);
  });

  it('clears validation when the locator itself changes', async () => {
    const entry = LibraryEntrySchema.parse((await create()).json());
    const updated = await ctx.app.inject({
      method: 'PUT',
      url: `${BASE}/locators/${entry.id}`,
      headers: { ...jsonHeaders, 'if-match': '"1"' },
      payload: { ...ENTRY, expression: 'signInBtn' },
    });
    const v2 = LibraryEntrySchema.parse(updated.json());
    expect(v2.validation).toBeUndefined();
    expect(v2.stability).toBeUndefined();
    expect(v2.score).toBeUndefined();
  });

  it('enforces optimistic concurrency', async () => {
    const entry = LibraryEntrySchema.parse((await create()).json());
    const url = `${BASE}/locators/${entry.id}`;
    const noHeader = await ctx.app.inject({
      method: 'PUT',
      url,
      headers: jsonHeaders,
      payload: ENTRY,
    });
    expect(noHeader.statusCode).toBe(428);
    expect(code(noHeader.body)).toBe('VALIDATION_PRECONDITION_REQUIRED');
    const stale = await ctx.app.inject({
      method: 'PUT',
      url,
      headers: { ...jsonHeaders, 'if-match': '"7"' },
      payload: ENTRY,
    });
    expect(stale.statusCode).toBe(412);
    const badDelete = await ctx.app.inject({
      method: 'DELETE',
      url,
      headers: { ...authHeaders, 'if-match': '"9"' },
    });
    expect(badDelete.statusCode).toBe(412);
  });

  it('rejects duplicates in the same group (case-insensitive) but allows other groups', async () => {
    await create();
    const dup = await create({ ...ENTRY, name: 'Other', group: 'LOGIN PAGE' });
    expect(dup.statusCode).toBe(409);
    expect(code(dup.body)).toBe('LIBRARY_DUPLICATE');
    expect((await create({ ...ENTRY, group: 'Header' })).statusCode).toBe(201);
  });

  it('rejects sensitive content', async () => {
    for (const payload of [
      { ...ENTRY, expression: "input[value='eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0']" },
      { ...ENTRY, description: 'login for john.doe@example.com' },
      { ...ENTRY, name: 'key sk-live-abcdefghijklmnop1234' },
    ]) {
      const res = await create(payload);
      expect(res.statusCode).toBe(400);
      expect(code(res.body)).toBe('LIBRARY_SENSITIVE_CONTENT');
    }
  });

  it('validates input strictly', async () => {
    expect((await create({ ...ENTRY, strategy: 'javascript' })).statusCode).toBe(400);
    expect((await create({ ...ENTRY, extra: 1 })).statusCode).toBe(400);
    expect((await create({ ...ENTRY, name: '' })).statusCode).toBe(400);
    expect(
      (
        await create({
          ...ENTRY,
          validation: { ...ENTRY.validation, pageOrigin: 'javascript:alert(1)' },
        })
      ).statusCode,
    ).toBe(400);
    const badId = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/locators/abc`,
      headers: authHeaders,
    });
    expect(badId.statusCode).toBe(400);
    const badQuery = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/locators?limit=1000`,
      headers: authHeaders,
    });
    expect(badQuery.statusCode).toBe(400);
  });

  it('filters and paginates', async () => {
    for (let i = 0; i < 5; i += 1) {
      await create({
        ...ENTRY,
        name: `Item ${i}`,
        expression: `item-${i}`,
        strategy: i % 2 ? 'css' : 'id',
      });
    }
    const page1 = LibraryListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${BASE}/locators?limit=2`,
          headers: authHeaders,
        })
      ).json(),
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBe('2');
    const page3 = LibraryListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${BASE}/locators?limit=2&cursor=4`,
          headers: authHeaders,
        })
      ).json(),
    );
    expect(page3.items).toHaveLength(1);
    expect(page3.nextCursor).toBeUndefined();
    const css = LibraryListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${BASE}/locators?strategy=css`,
          headers: authHeaders,
        })
      ).json(),
    );
    expect(css.total).toBe(2);
  });

  it('moves a corrupt library file aside instead of overwriting it', async () => {
    await writeFile(join(ctx.dataDir, 'locator-library.json'), '{not json', 'utf8');
    const list = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/locators`,
      headers: authHeaders,
    });
    expect(list.statusCode).toBe(200);
    expect(LibraryListResponseSchema.parse(list.json()).total).toBe(0);
    const files = await readdir(ctx.dataDir);
    expect(files.some((f) => f.startsWith('locator-library.json.corrupt-'))).toBe(true);
  });
});

describe('library export / import', () => {
  it('round-trips through export and import, skipping duplicates', async () => {
    await create();
    await create({ ...ENTRY, name: 'Cancel', expression: 'cancelBtn' });
    const exported = await ctx.app.inject({
      method: 'GET',
      url: `${BASE}/export`,
      headers: authHeaders,
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-disposition']).toMatch(
      /^attachment; filename="locator-library-/,
    );
    const data = LibraryExportSchema.parse(exported.json());
    expect(data.entries).toHaveLength(2);

    const importRes = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/import`,
      headers: jsonHeaders,
      payload: {
        ...data,
        entries: [...data.entries, { ...ENTRY, name: 'New', expression: 'newBtn' }],
      },
    });
    expect(importRes.statusCode).toBe(200);
    expect(LibraryImportResponseSchema.parse(importRes.json())).toEqual({
      imported: 1,
      duplicatesSkipped: 2,
      total: 3,
    });
  });

  it('rejects the whole import if any entry is sensitive or malformed', async () => {
    const sensitive = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/import`,
      headers: jsonHeaders,
      payload: {
        format: 'ai-locator-library',
        version: 1,
        entries: [ENTRY, { ...ENTRY, expression: 'x', description: 'mail me at a@b.co' }],
      },
    });
    expect(sensitive.statusCode).toBe(400);
    expect(code(sensitive.body)).toBe('LIBRARY_SENSITIVE_CONTENT');
    expect(sensitive.json()).toMatchObject({
      error: { details: [{ path: 'entries.1.description' }] },
    });
    const wrongFormat = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/import`,
      headers: jsonHeaders,
      payload: { format: 'something-else', version: 1, entries: [ENTRY] },
    });
    expect(wrongFormat.statusCode).toBe(400);
    const list = LibraryListResponseSchema.parse(
      (
        await ctx.app.inject({ method: 'GET', url: `${BASE}/locators`, headers: authHeaders })
      ).json(),
    );
    expect(list.total).toBe(0);
  });
});
