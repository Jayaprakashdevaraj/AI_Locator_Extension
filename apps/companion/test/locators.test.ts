import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  GenerateLocatorsResponseSchema,
  ValidateLocatorsResponseSchema,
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

const PAGE = `
<form id="login">
  <label for="username">Username</label>
  <input id="username" name="username" type="text" value="john.doe@example.com">
  <input id="password" name="password" type="password" value="SuperSecret123!">
  <input type="hidden" name="csrf_token" value="a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4">
  <button id="loginBtn" class="btn primary" type="submit" onclick="steal()">Login</button>
  <button id="ember482" data-testid="cancel-button" type="button">Cancel</button>
</form>
<ul><li><button class="item">One</button></li><li><button class="item">Two</button></li></ul>`;

function post(url: string, payload: unknown) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/v1/locators/${url}`,
    headers: jsonHeaders,
    payload: payload as Record<string, unknown>,
  });
}

function code(body: string): string {
  return ApiErrorResponseSchema.parse(JSON.parse(body)).error.code;
}

describe('POST /api/v1/locators/generate', () => {
  it('returns ranked, measured and verified candidates', async () => {
    const res = await post('generate', { html: PAGE, selector: '#loginBtn' });
    expect(res.statusCode).toBe(200);
    const body = GenerateLocatorsResponseSchema.parse(res.json());
    expect(body.matchCount).toBe(1);
    const [result] = body.results;
    const best = result!.locators.candidates[0]!;
    expect(best).toMatchObject({
      uniqueness: 'unique',
      matchCount: 1,
      validation: 'intended-element-verified',
    });
    const expressions = result!.locators.candidates.map((c) => `${c.strategy}:${c.expression}`);
    expect(expressions).toEqual(
      expect.arrayContaining([
        'id:loginBtn',
        'css:button#loginBtn',
        "xpath://button[@id='loginBtn']",
        "css:button[type='submit']",
      ]),
    );
    // Scores are sorted and explained.
    const scores = result!.locators.candidates.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(best.rationale.length).toBeGreaterThan(0);
    expect(result!.locators.notes.join(' ')).toMatch(/pasted HTML/);
  });

  it('flags a generated id and prefers the test attribute', async () => {
    const body = GenerateLocatorsResponseSchema.parse(
      (await post('generate', { html: PAGE, selector: '[data-testid]' })).json(),
    );
    const set = body.results[0]!.locators;
    expect(set.candidates[0]!.basis).toBe('test-attribute');
    expect(set.candidates.find((c) => c.strategy === 'id')?.dynamicAttributeRisk).toBe('high');
    expect(set.dynamicFindings[0]).toMatchObject({ target: 'attribute:id', risk: 'high' });
  });

  it('never leaks form values or secrets in the response', async () => {
    const res = await post('generate', { html: PAGE, selector: 'input' });
    expect(res.statusCode).toBe(200);
    for (const secret of ['john.doe', 'SuperSecret123', 'a1b2c3d4e5f6', 'steal()']) {
      expect(res.body).not.toContain(secret);
    }
  });

  it('returns several results for a multi-match selector, bounded by maxResults', async () => {
    const body = GenerateLocatorsResponseSchema.parse(
      (await post('generate', { html: PAGE, selector: 'button', maxResults: 2 })).json(),
    );
    expect(body).toMatchObject({ matchCount: 4, returnedCount: 2, truncated: true });
  });

  it('rejects a selector that matches nothing, invalid selectors and unknown fields', async () => {
    const none = await post('generate', { html: PAGE, selector: '#missing' });
    expect(none.statusCode).toBe(422);
    expect(code(none.body)).toBe('LOCATOR_TARGET_NOT_FOUND');
    const bad = await post('generate', { html: PAGE, selector: 'div[' });
    expect(code(bad.body)).toBe('DOM_INVALID_SELECTOR');
    const extra = await post('generate', { html: PAGE, selector: 'p', runScripts: true });
    expect(extra.statusCode).toBe(400);
    const missing = await post('generate', { html: PAGE });
    expect(missing.statusCode).toBe(400);
  });

  it('does not execute scripts in pasted HTML', async () => {
    const res = await post('generate', {
      html: `<p id="t">safe</p><script>document.getElementById('t').textContent='pwned'</script>`,
      selector: '#t',
    });
    const body = GenerateLocatorsResponseSchema.parse(res.json());
    expect(body.results[0]!.element.visibleText).toBe('safe');
  });
});

describe('POST /api/v1/locators/validate', () => {
  it('reports zero, one and multiple matches with intended-element verification', async () => {
    const res = await post('validate', {
      html: PAGE,
      targetSelector: '#loginBtn',
      locators: [
        { strategy: 'id', expression: 'loginBtn' },
        { strategy: 'className', expression: 'item' },
        { strategy: 'css', expression: '.does-not-exist' },
        { strategy: 'xpath', expression: "//button[normalize-space()='Login']" },
        { strategy: 'id', expression: 'username' },
      ],
    });
    expect(res.statusCode).toBe(200);
    const body = ValidateLocatorsResponseSchema.parse(res.json());
    expect(body.targetMatchCount).toBe(1);
    const [one, many, none, text, wrong] = body.results;
    expect(one).toMatchObject({
      matchCount: 1,
      uniqueness: 'unique',
      intendedElement: 'verified',
      validation: 'intended-element-verified',
    });
    expect(many).toMatchObject({
      matchCount: 2,
      uniqueness: 'multiple',
      intendedElement: 'mismatch',
      validation: 'failed',
    });
    expect(none).toMatchObject({ matchCount: 0, uniqueness: 'no-match', validation: 'failed' });
    expect(text).toMatchObject({ matchCount: 1, intendedElement: 'verified' });
    expect(wrong).toMatchObject({
      uniqueness: 'unique',
      intendedElement: 'mismatch',
      validation: 'failed',
    });
  });

  it('without a target, never claims intended-element verification', async () => {
    const body = ValidateLocatorsResponseSchema.parse(
      (
        await post('validate', {
          html: PAGE,
          locators: [{ strategy: 'id', expression: 'loginBtn' }],
        })
      ).json(),
    );
    expect(body.results[0]).toMatchObject({
      uniqueness: 'unique',
      intendedElement: 'not-checked',
      validation: 'dom-validated',
    });
  });

  it('reports invalid and too-complex expressions per locator', async () => {
    const body = ValidateLocatorsResponseSchema.parse(
      (
        await post('validate', {
          html: PAGE,
          locators: [
            { strategy: 'css', expression: 'div[' },
            { strategy: 'xpath', expression: '//*[following::*]' },
            { strategy: 'xpath', expression: '//button/text()' },
          ],
        })
      ).json(),
    );
    expect(body.results.map((r) => r.errorCode)).toEqual([
      'LOCATOR_INVALID_EXPRESSION',
      'LOCATOR_TOO_COMPLEX',
      'LOCATOR_INVALID_EXPRESSION',
    ]);
    expect(body.results.every((r) => r.validation === 'failed')).toBe(true);
  });

  it('rejects bad requests', async () => {
    expect((await post('validate', { html: PAGE, locators: [] })).statusCode).toBe(400);
    expect(
      (
        await post('validate', {
          html: PAGE,
          locators: [{ strategy: 'js', expression: 'alert(1)' }],
        })
      ).statusCode,
    ).toBe(400);
    const tooMany = Array.from({ length: 51 }, () => ({ strategy: 'id', expression: 'x' }));
    expect((await post('validate', { html: PAGE, locators: tooMany })).statusCode).toBe(400);
    const longExpr = await post('validate', {
      html: PAGE,
      locators: [{ strategy: 'css', expression: 'a'.repeat(501) }],
    });
    expect(longExpr.statusCode).toBe(400);
    const noTarget = await post('validate', {
      html: PAGE,
      targetSelector: '#nope',
      locators: [{ strategy: 'id', expression: 'x' }],
    });
    expect(code(noTarget.body)).toBe('LOCATOR_TARGET_NOT_FOUND');
  });

  it('requires authentication', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/locators/validate',
      headers: { host: authHeaders.host, 'content-type': 'application/json' },
      payload: { html: PAGE, locators: [{ strategy: 'id', expression: 'x' }] },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('large pasted documents', () => {
  const rows = Array.from(
    { length: 1000 },
    (_, i) => `<tr><td>${i}</td><td><button class="btn">Edit</button></td></tr>`,
  ).join('');
  const BIG = `<table id="grid">${rows}</table><button id="target" type="button">Save all</button>`;

  it('checks XPath syntax only above the element limit and stays fast', async () => {
    const started = performance.now();
    const res = await post('generate', { html: BIG, selector: '#target' });
    const elapsed = performance.now() - started;
    expect(res.statusCode).toBe(200);
    const set = GenerateLocatorsResponseSchema.parse(res.json()).results[0]!.locators;
    for (const c of set.candidates.filter((x) => x.strategy === 'xpath')) {
      expect(c.validation).toBe('syntax-validated');
      expect(c.uniqueness).toBe('unknown');
    }
    expect(set.candidates.find((c) => c.strategy === 'id')?.validation).toBe(
      'intended-element-verified',
    );
    expect(set.notes.join(' ')).toMatch(/Not measured/);
    expect(elapsed).toBeLessThan(10_000);
  });

  it('validate reports XPath as syntax-validated (not measured) on large documents', async () => {
    const body = ValidateLocatorsResponseSchema.parse(
      (
        await post('validate', {
          html: BIG,
          locators: [
            { strategy: 'xpath', expression: "//button[@id='target']" },
            { strategy: 'xpath', expression: '//button[' },
            { strategy: 'css', expression: '#target' },
          ],
        })
      ).json(),
    );
    expect(body.results[0]).toMatchObject({
      validation: 'syntax-validated',
      uniqueness: 'unknown',
    });
    expect(body.results[0]!.matchCount).toBeUndefined();
    expect(body.results[1]).toMatchObject({ errorCode: 'LOCATOR_INVALID_EXPRESSION' });
    expect(body.results[2]).toMatchObject({ matchCount: 1, uniqueness: 'unique' });
    expect(body.warnings.join(' ')).toMatch(/Not measured/);
  });
});

describe('slow-query guards on large pasted documents', () => {
  const rows = Array.from(
    { length: 1000 },
    (_, i) => `<tr><td>${i}</td><td><button class="btn">Edit</button></td></tr>`,
  ).join('');
  const BIG = `<table id="grid">${rows}</table>`;

  it('refuses :nth-* / :has() target selectors instead of blocking the server', async () => {
    for (const selector of ['tr:nth-child(500) button', 'tr:has(button)']) {
      const res = await post('generate', { html: BIG, selector });
      expect(res.statusCode).toBe(422);
      expect(code(res.body)).toBe('DOM_TOO_COMPLEX');
    }
    const normalize = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/dom/normalize',
      headers: jsonHeaders,
      payload: { html: BIG, selector: 'tr:nth-of-type(500)' },
    });
    expect(code(normalize.body)).toBe('DOM_TOO_COMPLEX');
  });

  it('syntax-checks positional CSS candidates instead of measuring them', async () => {
    // Pick a deep row element without a slow selector (the 1000th button is the last one).
    const html = BIG.replace(
      '<td>500</td><td><button class="btn">',
      '<td>500</td><td><button class="btn" name="row-edit">',
    );
    const started = performance.now();
    const res = await post('generate', { html, selector: "[name='row-edit']" });
    expect(performance.now() - started).toBeLessThan(10_000);
    const set = GenerateLocatorsResponseSchema.parse(res.json()).results[0]!.locators;
    const positional = set.candidates.find((c) => c.basis === 'positional')!;
    expect(positional.expression).toContain(':nth-of-type(');
    expect(positional).toMatchObject({ validation: 'syntax-validated', uniqueness: 'unknown' });
    expect(set.candidates.find((c) => c.strategy === 'name')?.uniqueness).toBe('unique');
  });
});
