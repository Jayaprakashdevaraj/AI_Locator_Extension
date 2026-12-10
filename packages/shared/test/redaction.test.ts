import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CapturedElementSchema,
  isUnsafeUrl,
  redactAttributes,
  redactText,
  sanitizeCapturedElement,
  type CapturedElement,
} from '../src/index.js';

describe('redactText', () => {
  it.each([
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlMTIz'],
    ['Bearer', 'Authorization: Bearer abcdefghijklmnop123'],
    ['OpenAI-style key', 'sk-proj-abcdefghijklmnopqrstuv'],
    ['Anthropic-style key', 'sk-ant-api03-abcdefghijklmnopqrstuv'],
    ['GitHub token', 'ghp_abcdefghijklmnopqrstuvwxyz0123'],
    ['Groq key', 'gsk_abcdefghijklmnopqrstuvwxyz'],
    ['AWS key', 'AKIAABCDEFGHIJKLMNOP'],
    ['long hex', 'a'.repeat(16) + '0123456789abcdef'],
    ['long opaque', 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1u'],
  ])('masks %s', (_label, secret) => {
    const result = redactText(`value ${secret} end`);
    expect(result.value).not.toContain(secret);
    expect(result.reasons).toContain('secret-pattern');
  });

  it('masks e-mail addresses', () => {
    expect(redactText('mail a.b+c@sub.example.co.uk now').value).toBe('mail [REDACTED_EMAIL] now');
  });

  it('keeps ordinary locator-relevant text', () => {
    expect(redactText('Sign in to your account').value).toBe('Sign in to your account');
    expect(redactText('btn btn-primary login-button').reasons).toEqual([]);
  });

  it('hides sensitive URL query values but keeps the parameter name', () => {
    expect(redactText('/cb?code=XYZ&session_id=123&page=2').value).toBe(
      '/cb?code=[REDACTED]&session_id=[REDACTED]&page=2',
    );
  });

  it('truncates with an ellipsis and reports it', () => {
    const result = redactText('word '.repeat(100), 50);
    expect(result.value).toHaveLength(50);
    expect(result.value.endsWith('…')).toBe(true);
    expect(result.reasons).toContain('truncated');
  });

  it('is idempotent', () => {
    const once = redactText('token eyJabcdefghijk.eyJabcdefghijk.sig and x@y.io').value;
    expect(redactText(once).value).toBe(once);
  });

  it('stays fast on adversarial input (ReDoS guard)', () => {
    const inputs = [
      'a'.repeat(100_000),
      `${'a.'.repeat(50_000)}@`,
      `?${'x'.repeat(50_000)}=`,
      '0a'.repeat(50_000),
    ];
    const start = performance.now();
    for (const input of inputs) redactText(input);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('isUnsafeUrl', () => {
  it.each([
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<b>',
    'vbscript:x',
  ])('flags %s', (url) => {
    expect(isUnsafeUrl(url)).toBe(true);
  });
  it.each(['https://example.com', '/relative', '#anchor', 'mailto:x@y.z'])('allows %s', (url) => {
    expect(isUnsafeUrl(url)).toBe(false);
  });
});

describe('redactAttributes', () => {
  const run = (tag: string, attrs: Record<string, string>, type?: string) =>
    redactAttributes(
      tag,
      Object.entries(attrs).map(([name, value]) => ({ name, value })),
      type,
    );

  it('redacts sensitive attribute names but keeps locator attributes', () => {
    const { attributes } = run('div', {
      id: 'password',
      'data-testid': 'login',
      'data-auth-token': 'abc',
      'data-session-id': '42',
      'aria-describedby': 'hint',
      'data-author': 'Ann',
    });
    expect(attributes).toEqual({
      id: 'password',
      'data-testid': 'login',
      'data-auth-token': '[REDACTED]',
      'data-session-id': '[REDACTED]',
      'aria-describedby': 'hint',
      'data-author': 'Ann',
    });
  });

  it.each([
    ['text', true],
    ['password', true],
    ['hidden', true],
    ['email', true],
    ['submit', false],
    ['checkbox', false],
  ])('input type=%s value redacted=%s', (type, redacted) => {
    const { attributes } = run('input', { type, value: 'v1' }, type);
    expect(attributes.value === '[REDACTED]').toBe(redacted);
  });

  it('removes event handlers and unsafe URLs, ignores duplicate and invalid names', () => {
    const result = redactAttributes(
      'a',
      [
        { name: 'onclick', value: 'x()' },
        { name: 'OnMouseOver', value: 'y()' },
        { name: 'href', value: 'javascript:void(0)' },
        { name: 'id', value: 'first' },
        { name: 'id', value: 'second' },
        { name: 'bad name"', value: 'z' },
      ],
      undefined,
    );
    expect(result.attributes).toEqual({ href: '[REMOVED]', id: 'first' });
    expect(result.redactions.map((r) => r.reason)).toEqual(
      expect.arrayContaining(['event-handler', 'unsafe-url', 'invalid-attribute-name']),
    );
  });

  it('caps the number of attributes', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `data-a${i}`, value: 'x' }));
    const result = redactAttributes('div', many, undefined);
    expect(Object.keys(result.attributes)).toHaveLength(50);
    expect(result.redactions).toContainEqual({ target: 'attributes', reason: 'attribute-limit' });
  });
});

describe('sanitizeCapturedElement', () => {
  const base: CapturedElement = {
    captureId: randomUUID(),
    source: 'live-page',
    tagName: 'input',
    nthOfType: 1,
    inputType: 'text',
    attributes: { id: 'email', value: 'me@corp.com', onfocus: 'x()' },
    visibleText: 'token=eyJabcdefghijklmnop.eyJabcdefghijklmnop.sig',
    parentPath: [
      { tagName: 'div', nthOfType: 1, attributes: { 'data-csrf': 'abc' }, text: 'hi me@corp.com' },
    ],
    siblingSummary: [],
    framePath: [],
    shadowPath: [],
    hostsOpenShadowRoot: false,
    warnings: [],
    redactions: [],
    capturedAt: new Date().toISOString(),
  };

  it('re-redacts a tampered element and stays schema-valid', () => {
    const clean = sanitizeCapturedElement(base);
    const serialised = JSON.stringify(clean);
    expect(serialised).not.toContain('me@corp.com');
    expect(serialised).not.toContain('x()');
    expect(serialised).not.toContain('eyJabcdefghijklmnop');
    expect(clean.parentPath[0]?.attributes['data-csrf']).toBe('[REDACTED]');
    expect(CapturedElementSchema.safeParse(clean).success).toBe(true);
  });

  it('is idempotent', () => {
    const once = sanitizeCapturedElement(base);
    expect(sanitizeCapturedElement(once)).toEqual(once);
  });
});
