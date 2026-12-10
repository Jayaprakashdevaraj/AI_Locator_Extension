import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  NormalizeDomResponseSchema,
  type NormalizeDomResponse,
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

async function normalize(
  payload: unknown,
): Promise<{ status: number; body: NormalizeDomResponse; raw: string }> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/dom/normalize',
    headers: jsonHeaders,
    payload: payload as Record<string, unknown>,
  });
  return {
    status: res.statusCode,
    body:
      res.statusCode === 200 ? NormalizeDomResponseSchema.parse(res.json()) : (undefined as never),
    raw: res.body,
  };
}

const LOGIN_FORM = `
<form id="login-form" action="/login">
  <label for="username">Username</label>
  <input id="username" name="username" type="text" value="john.doe@example.com" placeholder="Enter user">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" value="SuperSecret123!">
  <input type="hidden" name="csrf_token" value="a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4">
  <button id="loginBtn" class="btn primary" type="submit" onclick="steal()">Login</button>
  <a id="help" href="javascript:alert(1)">Help</a>
  <a id="reset" href="/reset?token=abc123XYZ&amp;lang=en">Reset</a>
</form>`;

describe('POST /api/v1/dom/normalize', () => {
  it('extracts a selected element with role, accessible name and DOM context', async () => {
    const { status, body } = await normalize({ html: LOGIN_FORM, selector: '#loginBtn' });
    expect(status).toBe(200);
    expect(body.matchCount).toBe(1);
    const [button] = body.elements;
    expect(button?.tagName).toBe('button');
    expect(button?.role).toBe('button');
    expect(button?.accessibleName).toBe('Login');
    expect(button?.visibleText).toBe('Login');
    expect(button?.attributes).toMatchObject({
      id: 'loginBtn',
      class: 'btn primary',
      type: 'submit',
    });
    expect(button?.parentPath[0]).toMatchObject({
      tagName: 'form',
      attributes: { id: 'login-form' },
    });
    expect(button?.siblingSummary.length).toBeGreaterThan(0);
    expect(button?.source).toBe('manual-html');
    expect(button?.boundingBox).toBeUndefined();
  });

  it('drops event handler attributes', async () => {
    const { body } = await normalize({ html: LOGIN_FORM, selector: '#loginBtn' });
    expect(body.elements[0]?.attributes.onclick).toBeUndefined();
    expect(body.elements[0]?.redactions).toContainEqual({
      target: 'attribute:onclick',
      reason: 'event-handler',
    });
  });

  it('never returns password, text input or hidden values', async () => {
    const { body, raw } = await normalize({ html: LOGIN_FORM, selector: 'input' });
    expect(body.matchCount).toBe(3);
    expect(raw).not.toContain('SuperSecret123!');
    expect(raw).not.toContain('john.doe@example.com');
    expect(raw).not.toContain('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4');
    const password = body.elements.find((e) => e.inputType === 'password');
    expect(password?.attributes.value).toBe('[REDACTED]');
    // The attribute NAME 'name' is not sensitive, so name="password" is kept (useful for locators).
    expect(password?.attributes.name).toBe('password');
    expect(password?.warnings).toContain('Password field: its value is never captured.');
    const username = body.elements.find((e) => e.attributes.id === 'username');
    expect(username?.accessibleName).toBe('Username');
    expect(username?.role).toBe('textbox');
  });

  it('neutralises javascript: URLs and sensitive query parameters', async () => {
    const help = await normalize({ html: LOGIN_FORM, selector: '#help' });
    expect(help.body.elements[0]?.attributes.href).toBe('[REMOVED]');
    const reset = await normalize({ html: LOGIN_FORM, selector: '#reset' });
    expect(reset.body.elements[0]?.attributes.href).toBe('/reset?token=[REDACTED]&lang=en');
  });

  it('masks e-mails and tokens inside visible text', async () => {
    const { body, raw } = await normalize({
      html: '<p id="m">Contact jane@corp.com with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456</p>',
      selector: '#m',
    });
    expect(raw).not.toContain('jane@corp.com');
    expect(raw).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(body.elements[0]?.visibleText).toBe('Contact [REDACTED_EMAIL] with [REDACTED]');
  });

  it('does not execute scripts or event handlers in the pasted HTML', async () => {
    const { status, body } = await normalize({
      html: '<div id="t">safe</div><script>document.getElementById("t").textContent="pwned"</script><img src=x onerror="document.body.innerHTML=\'pwned\'">',
      selector: '#t',
    });
    expect(status).toBe(200);
    expect(body.elements[0]?.visibleText).toBe('safe');
  });

  it('uses the first element when no selector is given', async () => {
    const { body } = await normalize({ html: '<button id="only">Go</button>' });
    expect(body.matchCount).toBe(1);
    expect(body.elements[0]?.attributes.id).toBe('only');
    expect(body.warnings[0]).toMatch(/first element/);
  });

  it('reports measured zero / multiple matches', async () => {
    const none = await normalize({ html: LOGIN_FORM, selector: '.does-not-exist' });
    expect(none.body.matchCount).toBe(0);
    expect(none.body.elements).toEqual([]);
    const many = await normalize({ html: LOGIN_FORM, selector: 'label' });
    expect(many.body.matchCount).toBe(2);
  });

  it('caps returned matches at 50 and flags truncation', async () => {
    const html = Array.from({ length: 60 }, (_, i) => `<span class="s">${i}</span>`).join('');
    const { body } = await normalize({ html, selector: '.s' });
    expect(body.matchCount).toBe(60);
    expect(body.returnedCount).toBe(50);
    expect(body.truncated).toBe(true);
  });

  it('reports iframe boundaries', async () => {
    const { body } = await normalize({
      html: '<iframe id="f1" src="https://other.example/page?secret=1"></iframe><iframe id="f2" sandbox src="/x"></iframe>',
      selector: 'iframe',
    });
    expect(body.boundaries.frames).toHaveLength(2);
    expect(body.boundaries.frames[0]?.srcOrigin).toBe('https://other.example');
    // Pasted HTML has no loaded frame content: never claim access.
    expect(body.boundaries.frames[0]?.status).toBe('unknown');
    expect(body.boundaries.frames[1]?.status).toBe('inaccessible');
    expect(body.elements[0]?.frameBoundary?.tagName).toBe('iframe');
    expect(JSON.stringify(body)).not.toContain('secret=1');
  });

  it('detects declarative shadow roots', async () => {
    const { body } = await normalize({
      html: '<my-widget id="w"><template shadowrootmode="open"><button>In shadow</button></template></my-widget><x-closed><template shadowrootmode="closed"><b>hidden</b></template></x-closed>',
      selector: 'my-widget',
    });
    const modes = body.boundaries.shadowHosts.map((h) => `${h.hostTagName}:${h.mode}`);
    expect(modes).toContain('my-widget:open');
    expect(body.warnings.join(' ')).toMatch(/shadow/);
  });

  it.each([
    [{ html: '' }, 'VALIDATION_INVALID_REQUEST'],
    [{ html: '<p></p>', selector: '' }, 'VALIDATION_INVALID_REQUEST'],
    [{ html: '<p></p>', selector: 'x'.repeat(501) }, 'VALIDATION_INVALID_REQUEST'],
    [{ html: '<p></p>', extra: true }, 'VALIDATION_INVALID_REQUEST'],
    [{ html: '<p></p>', selector: 'div[' }, 'DOM_INVALID_SELECTOR'],
    [{ html: 'x'.repeat(500_001) }, 'VALIDATION_INVALID_REQUEST'],
  ])('rejects invalid input %#', async (payload, code) => {
    const { status, raw } = await normalize(payload);
    expect(status).toBe(400);
    expect(ApiErrorResponseSchema.parse(JSON.parse(raw)).error.code).toBe(code);
  });

  it('rejects documents with too many elements', async () => {
    const html = '<i></i>'.repeat(50_001);
    const { status, raw } = await normalize({ html });
    expect(status).toBe(422);
    expect(ApiErrorResponseSchema.parse(JSON.parse(raw)).error.code).toBe('DOM_TOO_COMPLEX');
  });

  it('requires authentication', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/dom/normalize',
      headers: { host: authHeaders.host, 'content-type': 'application/json' },
      payload: { html: '<p></p>' },
    });
    expect(res.statusCode).toBe(401);
  });
});
