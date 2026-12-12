import { LOCATOR_LIMITS } from '../limits.js';
import { isRedactionClean, isSensitiveAttributeName } from '../redaction/redact.js';
import type { ElementSource } from '../schemas/dom.js';
import type {
  DynamicFinding,
  LevelOrUnknown,
  LocatorBasis,
  LocatorCandidate,
  LocatorScope,
  LocatorSet,
  LocatorStrategy,
  ShadowHostStep,
} from '../schemas/locators.js';
import { assessClassName, assessDynamicValue } from './dynamic.js';
import { cssIdent, cssString, safeTagName, xpathLiteral, xpathNameTest } from './escape.js';
import {
  evaluateLocator,
  isExpensiveQuery,
  isShadowQueryRoot,
  linkTextOf,
  xpathNormalizedText,
  type QueryRoot,
} from './evaluate.js';
import { scoreLocator } from './score.js';

/**
 * Locator Intelligence Engine (architecture §7.4). Generates candidates for a DOM element,
 * MEASURES each one against the element's own root (document or open shadow root), verifies it
 * resolves to the same node, and scores it with an explainable rationale.
 *
 * Privacy: a value is only used inside a locator if redaction would leave it unchanged, the
 * attribute name is not sensitive, and it is not a form value. Locators therefore never carry
 * secrets, e-mails or input values out of the page.
 */

export interface GenerateOptions {
  captureId: string;
  context: ElementSource;
  now: Date;
  /** Monotonic clock in ms (e.g. performance.now). Enables the evaluation time budget. */
  clock?: () => number;
  budgetMs?: number;
  maxCandidates?: number;
  /** false = XPath and :nth-* / :has() CSS candidates get a syntax check only (large pasted HTML). */
  measureExpensive?: boolean;
  skipReason?: string;
}

export const TEST_ATTRIBUTES = [
  'data-testid',
  'data-test-id',
  'data-test',
  'data-qa',
  'data-cy',
  'data-automation-id',
  'data-automation',
  'data-e2e',
] as const;

const DESCRIPTIVE_ATTRIBUTES = ['placeholder', 'title', 'alt', 'for'] as const;
const TYPE_TAGS = new Set(['input', 'button']);
const LABELABLE = new Set(['input', 'select', 'textarea']);
const NO_TEXT_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'frame',
  'html',
  'body',
]);
/** Unicode whitespace that JS \s collapses but XPath normalize-space() does not. */
const NON_XPATH_WHITESPACE = /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff\f\v]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

interface Draft {
  strategy: LocatorStrategy;
  expression: string;
  basis: LocatorBasis;
  dynamicRisk: LevelOrUnknown;
  warnings: string[];
}

/** A value may be embedded in a locator only if it is short, printable and redaction-clean. */
export function usableValue(
  value: string | null,
  max: number = LOCATOR_LIMITS.maxValueChars,
): string | undefined {
  if (value === null || value.length === 0 || value.length > max) return undefined;
  if (value.trim() !== value || CONTROL_CHARS.test(value)) return undefined;
  return isRedactionClean(value) ? value : undefined;
}

function attr(el: Element, name: string): string | undefined {
  if (isSensitiveAttributeName(name)) return undefined;
  return usableValue(el.getAttribute(name));
}

function queryRootOf(el: Element): QueryRoot | null {
  const root = el.getRootNode();
  return root.nodeType === 9 || root.nodeType === 11 ? (root as QueryRoot) : null;
}

function usableClasses(el: Element): { name: string; risk: LevelOrUnknown }[] {
  const raw = el.getAttribute('class');
  if (!raw) return [];
  const result: { name: string; risk: LevelOrUnknown }[] = [];
  for (const name of raw.split(/\s+/).slice(0, 30)) {
    if (!name || !usableValue(name, 64) || !assessClassName(name).usable) continue;
    const risk = assessDynamicValue(name).risk;
    if (risk === 'high') continue;
    result.push({ name, risk });
  }
  return result;
}

interface Anchor {
  css: string;
  xpath: string;
  element: Element;
}

/** Stable anchor for an element itself: a low-risk test attribute or id. */
function anchorFor(el: Element): Anchor | undefined {
  const tag = safeTagName(el);
  for (const name of TEST_ATTRIBUTES) {
    const value = attr(el, name);
    if (value && assessDynamicValue(value).risk === 'low') {
      return {
        css: `[${name}=${cssString(value)}]`,
        xpath: `${xpathNameTest(el)}[@${name}=${xpathLiteral(value)}]`,
        element: el,
      };
    }
  }
  const id = attr(el, 'id');
  if (id && assessDynamicValue(id).risk === 'low') {
    return {
      css: `${tag ?? ''}#${cssIdent(id)}`,
      xpath: `${xpathNameTest(el)}[@id=${xpathLiteral(id)}]`,
      element: el,
    };
  }
  return undefined;
}

function nearestAnchor(el: Element): Anchor | undefined {
  let parent = el.parentElement;
  for (let depth = 0; parent && depth < LOCATOR_LIMITS.maxAnchorDepth; depth += 1) {
    const anchor = anchorFor(parent);
    if (anchor) return anchor;
    parent = parent.parentElement;
  }
  return undefined;
}

function nthOfTypeIndex(el: Element): { index: number; total: number } {
  let index = 1;
  let total = 1;
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.localName === el.localName) {
      index += 1;
      total += 1;
    }
    sibling = sibling.previousElementSibling;
  }
  sibling = el.nextElementSibling;
  while (sibling) {
    if (sibling.localName === el.localName) total += 1;
    sibling = sibling.nextElementSibling;
  }
  return { index, total };
}

/** `a > b:nth-of-type(2) > c` from the anchor (or the root) down to the element. */
function positionalCss(el: Element, anchor: Anchor | undefined): string | undefined {
  const steps: string[] = [];
  let node: Element | null = el;
  while (node && node !== anchor?.element) {
    const tag = safeTagName(node);
    if (!tag) return undefined;
    const { index, total } = nthOfTypeIndex(node);
    steps.unshift(total > 1 ? `${tag}:nth-of-type(${index})` : tag);
    if (steps.length > LOCATOR_LIMITS.maxPathSteps) return undefined;
    node = node.parentElement;
  }
  if (anchor) steps.unshift(anchor.css);
  return steps.join(' > ');
}

/** `/html[1]/body[1]/div[2]/...` (light DOM only). */
function absoluteXPath(el: Element): string | undefined {
  const steps: string[] = [];
  let node: Element | null = el;
  while (node) {
    steps.unshift(`${xpathNameTest(node)}[${nthOfTypeIndex(node).index}]`);
    if (steps.length > 30) return undefined;
    node = node.parentElement;
  }
  return `/${steps.join('/')}`;
}

function textCandidateValue(el: Element, tag: string | undefined): string | undefined {
  if (!tag || NO_TEXT_TAGS.has(tag) || el.childElementCount > 3) return undefined;
  const text = xpathNormalizedText(el);
  if (NON_XPATH_WHITESPACE.test(el.textContent.slice(0, 2000))) return undefined;
  return usableValue(text, LOCATOR_LIMITS.maxTextChars);
}

function localPart(
  el: Element,
  tag: string,
  classes: { name: string }[],
): { css: string; xpath: string } {
  const xtag = xpathNameTest(el);
  const name = attr(el, 'name');
  if (name)
    return {
      css: `${tag}[name=${cssString(name)}]`,
      xpath: `${xtag}[@name=${xpathLiteral(name)}]`,
    };
  const type = attr(el, 'type');
  if (type && TYPE_TAGS.has(tag)) {
    return {
      css: `${tag}[type=${cssString(type)}]`,
      xpath: `${xtag}[@type=${xpathLiteral(type)}]`,
    };
  }
  const cls = classes[0];
  if (cls) {
    return {
      css: `${tag}.${cssIdent(cls.name)}`,
      xpath: `${xtag}[contains(concat(' ', normalize-space(@class), ' '), ${xpathLiteral(` ${cls.name} `)})]`,
    };
  }
  return { css: tag, xpath: xtag };
}

function collectDrafts(el: Element, scope: LocatorScope): Draft[] {
  const drafts: Draft[] = [];
  const tag = safeTagName(el);
  const xtag = xpathNameTest(el);
  const cssTag = tag ?? '';
  const inDocument = scope === 'document';
  const add = (
    strategy: LocatorStrategy,
    expression: string,
    basis: LocatorBasis,
    dynamicRisk: LevelOrUnknown,
    warnings: string[] = [],
  ): void => {
    if (expression.length > LOCATOR_LIMITS.maxExpressionChars) return;
    if (
      !inDocument &&
      (strategy === 'xpath' || strategy === 'linkText' || strategy === 'partialLinkText')
    ) {
      return;
    }
    drafts.push({ strategy, expression, basis, dynamicRisk, warnings });
  };
  const generatedWarning = (what: string, reason: string): string[] => [
    `${what} looks generated (${reason}); it may change between page loads or builds.`,
  ];

  // 1. Dedicated test attributes.
  let testAttributes = 0;
  for (const name of TEST_ATTRIBUTES) {
    const value = attr(el, name);
    if (!value || testAttributes >= 2) continue;
    testAttributes += 1;
    const dyn = assessDynamicValue(value);
    const warn = dyn.risk === 'high' ? generatedWarning(name, dyn.reason) : [];
    add('css', `[${name}=${cssString(value)}]`, 'test-attribute', dyn.risk, warn);
    add('xpath', `//${xtag}[@${name}=${xpathLiteral(value)}]`, 'test-attribute', dyn.risk, warn);
  }

  // 2. id.
  const id = attr(el, 'id');
  if (id) {
    const dyn = assessDynamicValue(id);
    const warn = dyn.risk === 'low' ? [] : generatedWarning('id', dyn.reason);
    add('id', id, 'id', dyn.risk, warn);
    add('css', `${cssTag}#${cssIdent(id)}`, 'id', dyn.risk, warn);
    add('xpath', `//${xtag}[@id=${xpathLiteral(id)}]`, 'id', dyn.risk, warn);
  }

  // 3. name.
  const name = attr(el, 'name');
  if (name) {
    const dyn = assessDynamicValue(name);
    const warn = dyn.risk === 'low' ? [] : generatedWarning('name', dyn.reason);
    add('name', name, 'name', dyn.risk, warn);
    if (tag) add('css', `${tag}[name=${cssString(name)}]`, 'name', dyn.risk, warn);
  }

  // 4. Accessible label.
  const ariaLabel = attr(el, 'aria-label');
  if (ariaLabel) {
    const dyn = assessDynamicValue(ariaLabel);
    add('css', `${cssTag}[aria-label=${cssString(ariaLabel)}]`, 'aria', dyn.risk);
    add('xpath', `//${xtag}[@aria-label=${xpathLiteral(ariaLabel)}]`, 'aria', dyn.risk);
  }

  // 5. Descriptive attributes.
  for (const attrName of DESCRIPTIVE_ATTRIBUTES) {
    const value = attr(el, attrName);
    if (value)
      add(
        'css',
        `${cssTag}[${attrName}=${cssString(value)}]`,
        'attribute',
        assessDynamicValue(value).risk,
      );
  }
  const type = attr(el, 'type');
  if (type && tag && TYPE_TAGS.has(tag))
    add('css', `${tag}[type=${cssString(type)}]`, 'attribute', 'low');
  if (tag === 'a') {
    const href = attr(el, 'href');
    if (href && /^\/[^?#]{0,99}$/.test(href)) {
      add('css', `a[href=${cssString(href)}]`, 'attribute', assessDynamicValue(href).risk);
    }
  }

  // 6. Visible text and link text.
  const text = textCandidateValue(el, tag);
  if (text) add('xpath', `//${xtag}[normalize-space()=${xpathLiteral(text)}]`, 'text', 'low');
  if (tag === 'a' && el.hasAttribute('href')) {
    const linkText = usableValue(linkTextOf(el), LOCATOR_LIMITS.maxTextChars);
    if (linkText) {
      add('linkText', linkText, 'link-text', 'low');
      if (linkText.length >= 20) {
        const words = linkText.split(' ');
        let prefix = '';
        for (const word of words) {
          prefix = prefix ? `${prefix} ${word}` : word;
          if (prefix.length >= 10) break;
        }
        if (prefix.length < linkText.length) {
          add('partialLinkText', prefix, 'link-text', 'low', [
            'Partial link text: matches any link containing this text.',
          ]);
        }
      }
    }
  }

  // 7. Classes.
  const classes = usableClasses(el);
  const firstClass = classes[0];
  if (firstClass) {
    add('className', firstClass.name, 'class', firstClass.risk);
    if (tag) add('css', `${tag}.${cssIdent(firstClass.name)}`, 'class', firstClass.risk);
    const secondClass = classes[1];
    if (tag && secondClass) {
      add(
        'css',
        `${tag}.${cssIdent(firstClass.name)}.${cssIdent(secondClass.name)}`,
        'class',
        firstClass.risk === 'low' && secondClass.risk === 'low' ? 'low' : 'medium',
      );
    }
  }

  // 8. Relationship to a stable ancestor.
  const anchor = nearestAnchor(el);
  if (anchor && tag) {
    const local = localPart(el, tag, classes);
    add('css', `${anchor.css} ${local.css}`, 'relationship', 'low');
    add('xpath', `//${anchor.xpath}//${local.xpath}`, 'relationship', 'low');
  }

  // 9. Associated <label> (form controls, light DOM only).
  if (tag && LABELABLE.has(tag) && inDocument) {
    const wrapping = el.parentElement?.closest('label');
    const wrapText = wrapping
      ? usableValue(xpathNormalizedText(wrapping), LOCATOR_LIMITS.maxTextChars)
      : undefined;
    if (wrapText)
      add('xpath', `//label[normalize-space()=${xpathLiteral(wrapText)}]//${xtag}`, 'label', 'low');
    const ownId = el.getAttribute('id');
    if (ownId) {
      const doc = el.ownerDocument;
      const forLabel = Array.from(doc.querySelectorAll('label'))
        .slice(0, 500)
        .find((label) => label.getAttribute('for') === ownId);
      const forText = forLabel
        ? usableValue(xpathNormalizedText(forLabel), LOCATOR_LIMITS.maxTextChars)
        : undefined;
      if (forText) {
        add(
          'xpath',
          `//label[normalize-space()=${xpathLiteral(forText)}]/following::${xtag}[1]`,
          'label',
          'low',
        );
      }
    }
  }

  // 10. Fallbacks: always flagged as fragile.
  const positional = positionalCss(el, anchor);
  if (positional) {
    add('css', positional, 'positional', 'low', [
      'Depends on DOM position: breaks when siblings are added or reordered.',
    ]);
  }
  if (inDocument) {
    const absolute = absoluteXPath(el);
    if (absolute) {
      add('xpath', absolute, 'absolute', 'low', [
        'Absolute XPath: breaks on almost any layout change.',
      ]);
    }
  }

  // De-duplicate.
  const seen = new Set<string>();
  return drafts.filter((d) => {
    const key = `${d.strategy}|${d.expression}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dynamicFindings(el: Element): DynamicFinding[] {
  const findings: DynamicFinding[] = [];
  const push = (target: string, value: string): void => {
    if (findings.length >= LOCATOR_LIMITS.maxDynamicFindings) return;
    const assessment = assessDynamicValue(value);
    if (assessment.risk === 'low') return;
    findings.push({ target, risk: assessment.risk, reason: assessment.reason });
  };
  for (const name of ['id', 'name', 'for', ...TEST_ATTRIBUTES]) {
    const value = el.getAttribute(name);
    if (value) push(`attribute:${name}`, value);
  }
  const raw = el.getAttribute('class');
  for (const cls of raw ? raw.split(/\s+/).slice(0, 30) : []) {
    if (!cls) continue;
    // Never echo a class name that redaction would hide.
    push(usableValue(cls, 64) ? `class:${cls}` : 'class:(hidden)', cls);
  }
  return findings;
}

function shadowHostChain(el: Element): ShadowHostStep[] {
  const hosts: Element[] = [];
  let root = el.getRootNode();
  while (root.nodeType === 11 && 'host' in root && hosts.length < 10) {
    const host = (root as ShadowRoot).host;
    hosts.unshift(host);
    root = host.getRootNode();
  }
  return hosts.map((host) => {
    const hostRoot = queryRootOf(host);
    const tag = safeTagName(host);
    const options: string[] = [];
    const anchor = anchorFor(host);
    if (anchor) options.push(anchor.css);
    if (tag) options.push(tag);
    for (const selector of options) {
      if (!hostRoot) break;
      const outcome = evaluateLocator(hostRoot, { strategy: 'css', expression: selector }, host);
      if (outcome.evaluation.intendedElement === 'verified') {
        return {
          selector,
          matchCount: 1,
          uniqueness: 'unique' as const,
          hostTagName: tag ?? 'unknown',
        };
      }
    }
    return { uniqueness: 'unknown' as const, hostTagName: tag ?? 'unknown' };
  });
}

/** Generates, measures and ranks locator candidates for one element. */
export function generateLocators(el: Element, options: GenerateOptions): LocatorSet {
  const root = queryRootOf(el);
  const scope: LocatorScope = root && isShadowQueryRoot(root) ? 'shadow-root' : 'document';
  const drafts = collectDrafts(el, scope);
  const notes: string[] = [
    'Stability is an estimate from a single DOM snapshot; re-validate after a reload to gather evidence.',
  ];
  const started = options.clock?.();
  const budget = { hit: false };

  const candidates: LocatorCandidate[] = drafts.map((draft) => {
    const overBudget =
      started !== undefined &&
      options.clock !== undefined &&
      options.clock() - started > (options.budgetMs ?? LOCATOR_LIMITS.evaluationBudgetMs);
    if (overBudget) budget.hit = true;

    if (!root || overBudget) {
      const scored = scoreLocator({
        basis: draft.basis,
        expression: draft.expression,
        uniqueness: 'unknown',
        intendedElement: 'not-checked',
        dynamicRisk: draft.dynamicRisk,
        failed: false,
      });
      return {
        strategy: draft.strategy,
        expression: draft.expression,
        basis: draft.basis,
        scope,
        score: scored.score,
        scoreBreakdown: scored.breakdown,
        uniqueness: 'unknown',
        intendedElement: 'not-checked',
        stability: scored.stability,
        readability: scored.readability,
        maintainability: scored.maintainability,
        dynamicAttributeRisk: draft.dynamicRisk,
        validation: 'generated',
        rationale: scored.rationale.slice(0, LOCATOR_LIMITS.maxRationaleLines),
        warnings: draft.warnings.slice(0, 10),
      };
    }

    const { evaluation } = evaluateLocator(
      root,
      { strategy: draft.strategy, expression: draft.expression },
      el,
      {
        ...(options.measureExpensive !== undefined
          ? { measureExpensive: options.measureExpensive }
          : {}),
        ...(options.skipReason ? { skipReason: options.skipReason } : {}),
      },
    );
    const failed = !evaluation.syntaxValid || evaluation.errorCode !== undefined;
    const scored = scoreLocator({
      basis: draft.basis,
      expression: draft.expression,
      uniqueness: evaluation.uniqueness,
      ...(evaluation.matchCount !== undefined ? { matchCount: evaluation.matchCount } : {}),
      intendedElement: evaluation.intendedElement,
      dynamicRisk: draft.dynamicRisk,
      failed,
    });
    const warnings = [...draft.warnings];
    if (evaluation.uniqueness === 'multiple') {
      warnings.push(`Ambiguous: matches ${evaluation.matchCount ?? 'several'} elements.`);
    }
    if (evaluation.error && failed) warnings.push(evaluation.error);
    return {
      strategy: draft.strategy,
      expression: draft.expression,
      basis: draft.basis,
      scope,
      score: scored.score,
      scoreBreakdown: scored.breakdown,
      ...(evaluation.matchCount !== undefined ? { matchCount: evaluation.matchCount } : {}),
      ...(evaluation.countCapped ? { countCapped: true } : {}),
      uniqueness: evaluation.uniqueness,
      intendedElement: evaluation.intendedElement,
      stability: scored.stability,
      readability: scored.readability,
      maintainability: scored.maintainability,
      dynamicAttributeRisk: draft.dynamicRisk,
      validation: evaluation.validation,
      rationale: scored.rationale.slice(0, LOCATOR_LIMITS.maxRationaleLines),
      warnings: warnings.slice(0, 10),
    };
  });

  const rank = (c: LocatorCandidate): number =>
    c.validation === 'intended-element-verified' ? 1 : 0;
  candidates.sort(
    (a, b) => b.score - a.score || rank(b) - rank(a) || a.expression.length - b.expression.length,
  );

  if (!root)
    notes.push('Element is detached from the document: match counts could not be measured.');
  if (
    options.measureExpensive === false &&
    drafts.some((d) => isExpensiveQuery(d.strategy, d.expression))
  ) {
    notes.push(
      options.skipReason ??
        'Some candidates were syntax-checked only; their match counts were not measured.',
    );
  }
  if (budget.hit) {
    notes.push('Time budget reached: some candidates were not measured (uniqueness unknown).');
  }
  const chain = scope === 'shadow-root' ? shadowHostChain(el) : [];
  if (chain.length > 0) {
    notes.push(
      `Element is inside ${chain.length} shadow root(s): locate the host chain first; XPath and link-text strategies are not available inside shadow roots.`,
    );
  }
  if (candidates.length === 0) notes.push('No usable locator could be generated for this element.');

  return {
    captureId: options.captureId,
    context: options.context,
    generatedAt: options.now.toISOString(),
    candidates: candidates.slice(0, options.maxCandidates ?? LOCATOR_LIMITS.maxCandidates),
    shadowHostChain: chain,
    dynamicFindings: dynamicFindings(el),
    snapshots: 1,
    notes: notes.slice(0, 10),
  };
}
