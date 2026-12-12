import { JSDOM, VirtualConsole } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocatorSetSchema,
  SCORE_CAPS,
  assessClassName,
  assessDynamicValue,
  compareAttributes,
  complexityProblem,
  cssIdent,
  cssString,
  evaluateLocator,
  extractElement,
  fingerprintMatches,
  generateLocators,
  sanitizeLocatorSet,
  scoreLocator,
  xpathLiteral,
  type LocatorSet,
} from '../src/index.js';

const CAPTURE_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-12T00:00:00.000Z');
const doms: JSDOM[] = [];

function load(html: string): Document {
  const dom = new JSDOM(html, { virtualConsole: new VirtualConsole() });
  doms.push(dom);
  return dom.window.document;
}

afterEach(() => {
  for (const dom of doms.splice(0)) dom.window.close();
});

function generate(
  el: Element,
  extra: Partial<Parameters<typeof generateLocators>[1]> = {},
): LocatorSet {
  const set = generateLocators(el, {
    captureId: CAPTURE_ID,
    context: 'manual-html',
    now: NOW,
    ...extra,
  });
  // Every generated set must satisfy the public contract.
  expect(LocatorSetSchema.safeParse(set).success).toBe(true);
  return set;
}

function find(set: LocatorSet, strategy: string, expression: string) {
  return set.candidates.find((c) => c.strategy === strategy && c.expression === expression);
}

const LOGIN = `
  <form id="login">
    <label for="user">Username</label><input id="user" name="username" type="text">
    <label>Password <input type="password" name="pwd" value="hunter2"></label>
    <button id="loginBtn" class="btn primary" type="submit">Login</button>
    <a href="/reset?token=abc">Forgot password?</a>
  </form>`;

describe('escaping', () => {
  it('escapes CSS identifiers and strings', () => {
    expect(cssIdent('1abc')).toBe('\\31 abc');
    expect(cssIdent('a.b:c')).toBe('a\\.b\\:c');
    expect(cssIdent('-')).toBe('\\-');
    expect(cssString("it's")).toBe("'it\\'s'");
  });

  it('builds XPath literals that really match, including both quote kinds', () => {
    const doc = load(`<p>He said "it's"</p>`);
    const literal = xpathLiteral(`He said "it's"`);
    expect(literal.startsWith('concat(')).toBe(true);
    const outcome = evaluateLocator(doc, {
      strategy: 'xpath',
      expression: `//p[normalize-space()=${literal}]`,
    });
    expect(outcome.evaluation.matchCount).toBe(1);
  });

  it('finds ids that need CSS escaping', () => {
    const doc = load(`<div id="1:weird.id">x</div>`);
    const el = doc.getElementById('1:weird.id')!;
    const set = generate(el);
    const css = set.candidates.find((c) => c.strategy === 'css' && c.basis === 'id');
    expect(css?.uniqueness).toBe('unique');
    expect(css?.intendedElement).toBe('verified');
  });
});

describe('dynamic attribute analysis', () => {
  it.each([
    ['ember123', 'high'],
    [':r1a:', 'high'],
    ['mui-42', 'high'],
    ['550e8400-e29b-41d4-a716-446655440000', 'high'],
    ['css-1x2y3z', 'high'],
    ['btn-a3f9c2e1', 'high'],
    ['x7Kp2Qz9', 'high'],
    ['input-1700000000', 'high'],
    ['item-3', 'medium'],
    ['12345', 'medium'],
    ['loginBtn', 'low'],
    ['nav-item', 'low'],
    ['deadbeefcafe', 'low'],
  ])('%s -> %s', (value, risk) => {
    expect(assessDynamicValue(value).risk).toBe(risk);
  });

  it('rejects utility and state classes as anchors', () => {
    expect(assessClassName('mt-4').usable).toBe(false);
    expect(assessClassName('flex').usable).toBe(false);
    expect(assessClassName('is-active').usable).toBe(false);
    expect(assessClassName('md:flex').usable).toBe(false);
    expect(assessClassName('login-button').usable).toBe(true);
  });
});

describe('generateLocators', () => {
  it('produces the expected candidates for a button and verifies them against the DOM', () => {
    const doc = load(LOGIN);
    const set = generate(doc.getElementById('loginBtn')!);

    for (const [strategy, expression] of [
      ['id', 'loginBtn'],
      ['css', 'button#loginBtn'],
      ['xpath', "//button[@id='loginBtn']"],
      ['css', "button[type='submit']"],
      ['xpath', "//button[normalize-space()='Login']"],
    ] as const) {
      const candidate = find(set, strategy, expression);
      expect(candidate, `${strategy} ${expression}`).toBeDefined();
      expect(candidate?.matchCount).toBe(1);
      expect(candidate?.validation).toBe('intended-element-verified');
    }
    const best = set.candidates[0]!;
    expect(best.uniqueness).toBe('unique');
    expect(best.score).toBeGreaterThan(70);
    expect(set.snapshots).toBe(1);
    expect(set.notes.join(' ')).toMatch(/single DOM snapshot/);
  });

  it('never labels a candidate unique without a measured match count of 1', () => {
    const doc = load(LOGIN);
    for (const el of Array.from(doc.querySelectorAll('input, button, a'))) {
      for (const c of generate(el).candidates) {
        if (c.uniqueness === 'unique') expect(c.matchCount).toBe(1);
        if (c.matchCount === undefined) expect(c.uniqueness).toBe('unknown');
      }
    }
  });

  it('every score is explained dimension by dimension', () => {
    const doc = load(LOGIN);
    for (const c of generate(doc.getElementById('loginBtn')!).candidates) {
      expect(c.scoreBreakdown.map((b) => b.dimension)).toEqual([
        'uniqueness',
        'stability',
        'readability',
        'maintainability',
        'relationship',
        'dynamicRisk',
      ]);
      expect(c.rationale.some((r) => r.includes('estimate from a single DOM snapshot'))).toBe(true);
    }
  });

  it('flags ambiguous locators (multiple matches) and caps their score', () => {
    const doc = load(
      `<ul><li><button class="item">A</button></li><li><button class="item">B</button></li><li><button class="item">C</button></li></ul>`,
    );
    const set = generate(doc.querySelectorAll('button')[1]!);
    const byClass = find(set, 'className', 'item')!;
    expect(byClass.uniqueness).toBe('multiple');
    expect(byClass.matchCount).toBe(3);
    expect(byClass.intendedElement).toBe('among-matches');
    expect(byClass.score).toBeLessThanOrEqual(SCORE_CAPS.multiple);
    expect(byClass.warnings.join(' ')).toMatch(/Ambiguous/);
    // The best candidate is still unique (text or position).
    expect(set.candidates[0]!.uniqueness).toBe('unique');
  });

  it('marks generated ids as high risk and prefers test attributes', () => {
    const doc = load(`<button id="ember123" data-testid="save-button">Save</button>`);
    const set = generate(doc.querySelector('button')!);
    const byId = find(set, 'id', 'ember123')!;
    expect(byId.dynamicAttributeRisk).toBe('high');
    expect(byId.warnings.join(' ')).toMatch(/looks generated/);
    expect(set.candidates[0]!.basis).toBe('test-attribute');
    expect(set.dynamicFindings).toContainEqual(
      expect.objectContaining({ target: 'attribute:id', risk: 'high' }),
    );
  });

  it('never puts secrets, e-mails or form values into locators', () => {
    const doc = load(`
      <input id="eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc" data-token="t0ps3cr3t" name="john.doe@example.com"
             value="hunter2" class="field" placeholder="ghp_abcdefghijklmnopqrstuvwxyz0123">`);
    const set = generate(doc.querySelector('input')!);
    const all = JSON.stringify(set);
    for (const secret of ['eyJ', 't0ps3cr3t', 'john.doe', 'hunter2', 'ghp_']) {
      expect(all).not.toContain(secret);
    }
  });

  it('uses label text for form controls', () => {
    const doc = load(LOGIN);
    const user = generate(doc.getElementById('user')!);
    const viaLabel = find(
      user,
      'xpath',
      "//label[normalize-space()='Username']/following::input[1]",
    );
    expect(viaLabel?.intendedElement).toBe('verified');
    const pwd = generate(doc.querySelector('input[type=password]')!);
    expect(find(pwd, 'xpath', "//label[normalize-space()='Password']//input")?.matchCount).toBe(1);
  });

  it('anchors relationship locators on a stable ancestor', () => {
    const doc = load(LOGIN);
    const set = generate(doc.getElementById('user')!);
    expect(find(set, 'css', "form#login input[name='username']")?.uniqueness).toBe('unique');
    expect(find(set, 'xpath', "//form[@id='login']//input[@name='username']")?.uniqueness).toBe(
      'unique',
    );
  });

  it('generates link text, and skips hrefs with query strings', () => {
    const doc = load(
      `<a href="/docs/getting-started">Read the getting started guide</a><a href="/x?token=1">Other</a>`,
    );
    const set = generate(doc.querySelector('a')!);
    expect(find(set, 'linkText', 'Read the getting started guide')?.uniqueness).toBe('unique');
    expect(set.candidates.some((c) => c.strategy === 'partialLinkText')).toBe(true);
    expect(find(set, 'css', "a[href='/docs/getting-started']")).toBeDefined();
    const other = generate(doc.querySelectorAll('a')[1]!);
    expect(JSON.stringify(other)).not.toContain('token');
  });

  it('flags positional and absolute fallbacks as fragile', () => {
    const doc = load(`<div><span>a</span><span>b</span></div>`);
    const set = generate(doc.querySelectorAll('span')[1]!);
    const absolute = set.candidates.find((c) => c.basis === 'absolute')!;
    expect(absolute.expression).toBe('/html[1]/body[1]/div[1]/span[2]');
    expect(absolute.uniqueness).toBe('unique');
    expect(absolute.maintainability).toBe('low');
    expect(absolute.warnings.join(' ')).toMatch(/Absolute XPath/);
    const positional = set.candidates.find((c) => c.basis === 'positional')!;
    expect(positional.expression).toContain(':nth-of-type(2)');
  });

  it('scopes candidates to open shadow roots and reports the host chain', () => {
    const doc = load(`<my-widget id="widget"></my-widget>`);
    const host = doc.getElementById('widget')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<button id="inner" type="button">Inside</button>`;
    const set = generate(shadow.getElementById('inner')!);
    expect(set.candidates.length).toBeGreaterThan(0);
    for (const c of set.candidates) {
      expect(c.scope).toBe('shadow-root');
      expect(['xpath', 'linkText', 'partialLinkText']).not.toContain(c.strategy);
    }
    expect(find(set, 'id', 'inner')?.validation).toBe('intended-element-verified');
    expect(set.shadowHostChain).toEqual([
      {
        selector: 'my-widget#widget',
        matchCount: 1,
        uniqueness: 'unique',
        hostTagName: 'my-widget',
      },
    ]);
  });

  it('respects the time budget: unmeasured candidates are not called unique', () => {
    const doc = load(LOGIN);
    let t = 0;
    const set = generate(doc.getElementById('loginBtn')!, {
      clock: () => (t += 1000),
      budgetMs: 10,
    });
    expect(set.candidates.every((c) => c.uniqueness === 'unknown')).toBe(true);
    expect(set.candidates.every((c) => c.validation === 'generated')).toBe(true);
    expect(set.candidates.every((c) => c.score <= SCORE_CAPS.unknown)).toBe(true);
    expect(set.notes.join(' ')).toMatch(/Time budget/);
  });
});

describe('evaluateLocator', () => {
  const doc = (): Document => load(`<div class="a"></div><div class="a"></div><p id="x">t</p>`);

  it('reports zero, one and multiple matches', () => {
    const d = doc();
    const none = evaluateLocator(d, { strategy: 'css', expression: '.missing' }).evaluation;
    expect(none).toMatchObject({ matchCount: 0, uniqueness: 'no-match', validation: 'failed' });
    const one = evaluateLocator(
      d,
      { strategy: 'id', expression: 'x' },
      d.getElementById('x'),
    ).evaluation;
    expect(one).toMatchObject({
      matchCount: 1,
      uniqueness: 'unique',
      validation: 'intended-element-verified',
    });
    const many = evaluateLocator(d, { strategy: 'className', expression: 'a' }).evaluation;
    expect(many).toMatchObject({
      matchCount: 2,
      uniqueness: 'multiple',
      validation: 'dom-validated',
    });
  });

  it('detects a unique locator that resolves to the wrong element', () => {
    const d = doc();
    const result = evaluateLocator(
      d,
      { strategy: 'id', expression: 'x' },
      d.querySelector('div'),
    ).evaluation;
    expect(result).toMatchObject({
      uniqueness: 'unique',
      intendedElement: 'mismatch',
      validation: 'failed',
    });
  });

  it('rejects invalid syntax and non-element XPath results', () => {
    const d = doc();
    expect(evaluateLocator(d, { strategy: 'css', expression: 'div[' }).evaluation).toMatchObject({
      syntaxValid: false,
      errorCode: 'LOCATOR_INVALID_EXPRESSION',
    });
    expect(evaluateLocator(d, { strategy: 'xpath', expression: '//p[' }).evaluation.errorCode).toBe(
      'LOCATOR_INVALID_EXPRESSION',
    );
    expect(
      evaluateLocator(d, { strategy: 'xpath', expression: '//p/text()' }).evaluation.error,
    ).toMatch(/must select elements/);
    expect(
      evaluateLocator(d, { strategy: 'className', expression: 'a b' }).evaluation.errorCode,
    ).toBe('LOCATOR_INVALID_EXPRESSION');
  });

  it('blocks pathological expressions before running them', () => {
    expect(complexityProblem('xpath', '//*[following::*]')).toBeDefined();
    expect(complexityProblem('xpath', '//*/following::*')).toBeDefined();
    expect(complexityProblem('xpath', '//a[.//b]')).toBeDefined();
    expect(complexityProblem('xpath', '//a'.repeat(9))).toBeDefined();
    expect(complexityProblem('css', 'a:has(b):has(c)')).toBeDefined();
    expect(
      complexityProblem('xpath', "//label[normalize-space()='User']/following::input[1]"),
    ).toBeUndefined();
    expect(complexityProblem('xpath', "//form[@id='a']//input[@name='b']")).toBeUndefined();
    const result = evaluateLocator(load('<p></p>'), {
      strategy: 'xpath',
      expression: '//*[following::*]',
    });
    expect(result.evaluation.errorCode).toBe('LOCATOR_TOO_COMPLEX');
  });

  it('does not allow XPath inside a shadow root', () => {
    const d = load('<div id="h"></div>');
    const root = d.getElementById('h')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<p>x</p>';
    expect(
      evaluateLocator(root, { strategy: 'xpath', expression: '//p' }).evaluation.errorCode,
    ).toBe('LOCATOR_NOT_APPLICABLE');
    expect(evaluateLocator(root, { strategy: 'css', expression: 'p' }).evaluation.matchCount).toBe(
      1,
    );
  });
});

describe('scoring hard rules', () => {
  const base = {
    basis: 'id' as const,
    expression: 'loginBtn',
    dynamicRisk: 'low' as const,
    failed: false,
  };
  it('caps or zeroes scores regardless of weights', () => {
    expect(
      scoreLocator({ ...base, uniqueness: 'unique', matchCount: 1, intendedElement: 'verified' })
        .score,
    ).toBeGreaterThan(90);
    expect(
      scoreLocator({ ...base, uniqueness: 'no-match', matchCount: 0, intendedElement: 'mismatch' })
        .score,
    ).toBe(0);
    expect(
      scoreLocator({
        ...base,
        uniqueness: 'multiple',
        matchCount: 2,
        intendedElement: 'among-matches',
      }).score,
    ).toBeLessThanOrEqual(40);
    expect(
      scoreLocator({ ...base, uniqueness: 'unknown', intendedElement: 'not-checked' }).score,
    ).toBeLessThanOrEqual(50);
    expect(
      scoreLocator({ ...base, uniqueness: 'unique', matchCount: 1, intendedElement: 'mismatch' })
        .score,
    ).toBeLessThanOrEqual(10);
    expect(
      scoreLocator({
        ...base,
        uniqueness: 'unique',
        matchCount: 1,
        intendedElement: 'verified',
        failed: true,
      }).score,
    ).toBe(0);
  });
});

describe('evidence and sanitising', () => {
  it('compares two snapshots', () => {
    expect(compareAttributes({ id: 'a', class: 'x' }, { id: 'a', class: 'y', title: 't' })).toEqual(
      [
        { attribute: 'id', observation: 'unchanged' },
        { attribute: 'class', observation: 'changed' },
        { attribute: 'title', observation: 'added' },
      ],
    );
  });

  it('fingerprints ignore classes, masked values and generated ids', () => {
    const prev = {
      tagName: 'input',
      attributes: { name: 'q', class: 'a', id: 'ember1', value: '[REDACTED]' },
    };
    expect(
      fingerprintMatches(prev, {
        tagName: 'input',
        attributes: { name: 'q', class: 'b', id: 'ember9' },
      }),
    ).toBe(true);
    expect(fingerprintMatches(prev, { tagName: 'input', attributes: { name: 'other' } })).toBe(
      false,
    );
    expect(fingerprintMatches(prev, { tagName: 'select', attributes: { name: 'q' } })).toBe(false);
  });

  it('drops candidates that could carry secrets and rejects malformed sets', () => {
    const doc = load(LOGIN);
    const set = generate(doc.getElementById('loginBtn')!);
    const tampered = {
      ...set,
      candidates: [
        ...set.candidates.slice(0, 2),
        { ...set.candidates[0]!, expression: '#eyJhbGciOiJIUzI1NiJ9abcdef' },
      ],
    };
    const clean = sanitizeLocatorSet(tampered)!;
    expect(clean.candidates).toHaveLength(2);
    expect(sanitizeLocatorSet({ ...set, extra: true })).toBeUndefined();
  });
});

describe('syntax-only XPath mode (large pasted documents)', () => {
  it('compiles XPath without running it and never claims a match count', () => {
    const d = load('<p id="x">t</p>');
    const ok = evaluateLocator(d, { strategy: 'xpath', expression: "//p[@id='x']" }, null, {
      measureExpensive: false,
      skipReason: 'too big',
    }).evaluation;
    expect(ok).toMatchObject({
      syntaxValid: true,
      uniqueness: 'unknown',
      validation: 'syntax-validated',
      error: 'too big',
    });
    expect(ok.matchCount).toBeUndefined();
    const bad = evaluateLocator(d, { strategy: 'xpath', expression: '//p[' }, null, {
      measureExpensive: false,
    }).evaluation;
    expect(bad).toMatchObject({ syntaxValid: false, errorCode: 'LOCATOR_INVALID_EXPRESSION' });
    // CSS is unaffected.
    expect(
      evaluateLocator(d, { strategy: 'css', expression: '#x' }, null, { measureExpensive: false })
        .evaluation.matchCount,
    ).toBe(1);
  });

  it('generateLocators labels unmeasured XPath candidates honestly', () => {
    const doc = load(LOGIN);
    const set = generate(doc.getElementById('loginBtn')!, {
      measureExpensive: false,
      skipReason: 'big doc',
    });
    const xpaths = set.candidates.filter((c) => c.strategy === 'xpath');
    expect(xpaths.length).toBeGreaterThan(0);
    for (const c of xpaths) {
      expect(c).toMatchObject({ uniqueness: 'unknown', validation: 'syntax-validated' });
      expect(c.score).toBeLessThanOrEqual(SCORE_CAPS.unknown);
    }
    expect(find(set, 'id', 'loginBtn')?.validation).toBe('intended-element-verified');
    expect(set.notes).toContain('big doc');
  });
});

describe('performance regressions', () => {
  it('extracts and generates in near-linear time for a parent with 10,000 children', () => {
    const doc = load(
      '<div id="root">' + '<p><b>x</b></p>'.repeat(10_000) + '<button id="go">Go</button></div>',
    );
    const el = doc.getElementById('go')!;
    const started = performance.now();
    extractElement(el, {
      source: 'manual-html',
      captureId: CAPTURE_ID,
      now: NOW,
      includeBoundingBox: false,
    });
    generate(el, { measureExpensive: false });
    // Quadratic sibling iteration took tens of seconds here; linear takes well under a second.
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
