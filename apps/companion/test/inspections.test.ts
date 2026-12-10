import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AddElementsResponseSchema,
  ApiErrorResponseSchema,
  InspectionSchema,
  type CapturedElement,
} from '@ai-locator/shared';
import { InspectionStore } from '../src/inspections/inspection-store.js';
import { authHeaders, createTestApp, type TestContext } from './helpers.js';

let ctx: TestContext | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

const jsonHeaders = { ...authHeaders, 'content-type': 'application/json' };

function element(overrides: Partial<CapturedElement> = {}): CapturedElement {
  return {
    captureId: randomUUID(),
    source: 'live-page',
    tagName: 'button',
    nthOfType: 1,
    attributes: { id: 'loginBtn', type: 'submit' },
    visibleText: 'Login',
    accessibleName: 'Login',
    role: 'button',
    parentPath: [{ tagName: 'form', nthOfType: 1, attributes: { id: 'login-form' } }],
    siblingSummary: [],
    framePath: [],
    shadowPath: [],
    hostsOpenShadowRoot: false,
    boundingBox: { x: 10, y: 20, width: 80, height: 30 },
    warnings: [],
    redactions: [],
    capturedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function setup(store?: InspectionStore): Promise<TestContext> {
  ctx = await createTestApp({}, store ? { inspectionStore: store } : {});
  return ctx;
}

async function create(c: TestContext, payload: unknown = {}): Promise<string> {
  const res = await c.app.inject({
    method: 'POST',
    url: '/api/v1/inspections',
    headers: jsonHeaders,
    payload: payload as object,
  });
  expect(res.statusCode).toBe(201);
  return InspectionSchema.parse(res.json()).inspectionId;
}

describe('inspection sessions', () => {
  it('creates a session (with or without a body) and reads it back', async () => {
    const c = await setup();
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/inspections',
      headers: authHeaders,
    });
    expect(res.statusCode).toBe(201);
    const id = await create(c, { pageOrigin: 'https://app.example.com', label: 'Login page' });
    const get = await c.app.inject({
      method: 'GET',
      url: `/api/v1/inspections/${id}`,
      headers: authHeaders,
    });
    const inspection = InspectionSchema.parse(get.json());
    expect(inspection).toMatchObject({
      label: 'Login page',
      pageOrigin: 'https://app.example.com',
      elements: [],
    });
  });

  it.each([
    { pageOrigin: 'https://app.example.com/login' },
    { pageOrigin: 'javascript:alert(1)' },
    { label: '' },
    { extra: 1 },
  ])('rejects invalid create body %o', async (payload) => {
    const c = await setup();
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/inspections',
      headers: jsonHeaders,
      payload,
    });
    expect(res.statusCode).toBe(400);
  });

  it('adds elements, skips duplicates, removes one, and deletes the session', async () => {
    const c = await setup();
    const id = await create(c);
    const first = element();
    const add = await c.app.inject({
      method: 'POST',
      url: `/api/v1/inspections/${id}/elements`,
      headers: jsonHeaders,
      payload: { elements: [first, element({ attributes: { id: 'cancel' } })] },
    });
    expect(add.statusCode).toBe(200);
    const added = AddElementsResponseSchema.parse(add.json());
    expect(added.added).toHaveLength(2);
    expect(added.added[0]?.captureId).toBe(first.captureId);

    const dup = AddElementsResponseSchema.parse(
      (
        await c.app.inject({
          method: 'POST',
          url: `/api/v1/inspections/${id}/elements`,
          headers: jsonHeaders,
          payload: { elements: [element()] },
        })
      ).json(),
    );
    expect(dup.added).toHaveLength(0);
    expect(dup.duplicatesSkipped).toHaveLength(1);
    expect(dup.totalElements).toBe(2);

    const elementId = added.added[0]?.elementId ?? '';
    const del = await c.app.inject({
      method: 'DELETE',
      url: `/api/v1/inspections/${id}/elements/${elementId}`,
      headers: authHeaders,
    });
    expect(del.statusCode).toBe(204);
    const again = await c.app.inject({
      method: 'DELETE',
      url: `/api/v1/inspections/${id}/elements/${elementId}`,
      headers: authHeaders,
    });
    expect(again.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(again.json()).error.code).toBe('INSPECT_ELEMENT_NOT_FOUND');

    const get = InspectionSchema.parse(
      (
        await c.app.inject({
          method: 'GET',
          url: `/api/v1/inspections/${id}`,
          headers: authHeaders,
        })
      ).json(),
    );
    expect(get.elements).toHaveLength(1);

    expect(
      (
        await c.app.inject({
          method: 'DELETE',
          url: `/api/v1/inspections/${id}`,
          headers: authHeaders,
        })
      ).statusCode,
    ).toBe(204);
    const gone = await c.app.inject({
      method: 'GET',
      url: `/api/v1/inspections/${id}`,
      headers: authHeaders,
    });
    expect(gone.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(gone.json()).error.code).toBe('INSPECT_SESSION_NOT_FOUND');
  });

  it('re-redacts elements server-side (defence in depth)', async () => {
    const c = await setup();
    const id = await create(c);
    const leaky = element({
      tagName: 'input',
      inputType: 'password',
      attributes: { id: 'pwd', value: 'hunter2', 'data-auth-token': 'xyz', onclick: 'steal()' },
      visibleText: 'mail me at bob@example.com',
    });
    await c.app.inject({
      method: 'POST',
      url: `/api/v1/inspections/${id}/elements`,
      headers: jsonHeaders,
      payload: { elements: [leaky] },
    });
    const res = await c.app.inject({
      method: 'GET',
      url: `/api/v1/inspections/${id}`,
      headers: authHeaders,
    });
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('bob@example.com');
    expect(res.body).not.toContain('steal()');
    const stored = InspectionSchema.parse(res.json()).elements[0];
    expect(stored?.attributes).toEqual({
      id: 'pwd',
      value: '[REDACTED]',
      'data-auth-token': '[REDACTED]',
    });
  });

  it('rejects elements that violate the schema', async () => {
    const c = await setup();
    const id = await create(c);
    const bad = [
      { elements: [] },
      { elements: [{ ...element(), tagName: '<script>' }] },
      { elements: [{ ...element(), captureId: 'not-a-uuid' }] },
      { elements: [{ ...element(), unknown: true }] },
      { elements: [{ ...element(), visibleText: 'x'.repeat(201) }] },
      { elements: Array.from({ length: 26 }, () => element()) },
    ];
    for (const payload of bad) {
      const res = await c.app.inject({
        method: 'POST',
        url: `/api/v1/inspections/${id}/elements`,
        headers: jsonHeaders,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it('returns 400 for malformed ids and 404 for unknown ones', async () => {
    const c = await setup();
    expect(
      (await c.app.inject({ method: 'GET', url: '/api/v1/inspections/abc', headers: authHeaders }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await c.app.inject({
          method: 'GET',
          url: `/api/v1/inspections/${randomUUID()}`,
          headers: authHeaders,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('enforces the per-inspection element limit', async () => {
    const c = await setup(new InspectionStore({ maxElements: 2 }));
    const id = await create(c);
    const payload = {
      elements: [1, 2, 3].map((n) => element({ attributes: { id: `b${n}` } })),
    };
    const res = await c.app.inject({
      method: 'POST',
      url: `/api/v1/inspections/${id}/elements`,
      headers: jsonHeaders,
      payload,
    });
    expect(res.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe('INSPECT_ELEMENT_LIMIT');
  });

  it('expires sessions after the sliding TTL', async () => {
    let now = 1_000_000;
    const c = await setup(new InspectionStore({ now: () => now, ttlMs: 1000 }));
    const id = await create(c);
    now += 900;
    expect(
      (
        await c.app.inject({
          method: 'GET',
          url: `/api/v1/inspections/${id}`,
          headers: authHeaders,
        })
      ).statusCode,
    ).toBe(200);
    now += 900; // still alive: the GET above extended the TTL
    expect(
      (
        await c.app.inject({
          method: 'GET',
          url: `/api/v1/inspections/${id}`,
          headers: authHeaders,
        })
      ).statusCode,
    ).toBe(200);
    now += 1001;
    expect(
      (
        await c.app.inject({
          method: 'GET',
          url: `/api/v1/inspections/${id}`,
          headers: authHeaders,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('evicts the least recently used session at the cap', () => {
    const store = new InspectionStore({ maxSessions: 2 });
    const a = store.create({}).inspectionId;
    const b = store.create({}).inspectionId;
    store.get(a); // a becomes most recently used
    store.create({});
    expect(store.size).toBe(2);
    expect(() => store.get(b)).toThrow();
    expect(store.get(a).inspectionId).toBe(a);
  });
});
