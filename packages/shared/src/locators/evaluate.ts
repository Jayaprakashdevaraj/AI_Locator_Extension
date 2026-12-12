import type { ErrorCode } from '../errors.js';
import { LOCATOR_LIMITS } from '../limits.js';
import type {
  IntendedElement,
  LocatorEvaluation,
  LocatorInput,
  LocatorStrategy,
  LocatorValidationState,
  Uniqueness,
} from '../schemas/locators.js';
import { cssIdent, cssString } from './escape.js';

/**
 * Measures how many elements a locator matches in a root (document or open shadow root) and
 * whether the intended element is among them. Uses only standard DOM APIs (browser + jsdom).
 * Locators are QUERIES, never code: only querySelectorAll / document.evaluate are used.
 */

export type QueryRoot = Document | ShadowRoot;

export interface EvaluationOutcome {
  evaluation: LocatorEvaluation;
  /** First matches (for highlighting), at most maxHighlights. */
  matches: Element[];
}

const SHADOW_INCOMPATIBLE: ReadonlySet<LocatorStrategy> = new Set([
  'xpath',
  'linkText',
  'partialLinkText',
]);

/** XPathResult.ORDERED_NODE_SNAPSHOT_TYPE (the global constant is absent in Node). */
const ORDERED_NODE_SNAPSHOT_TYPE = 7;

export function isShadowQueryRoot(root: QueryRoot): root is ShadowRoot {
  return root.nodeType === 11;
}

export function documentOf(root: QueryRoot): Document {
  if (root.nodeType === 9) return root as Document;
  // A shadow root always belongs to a document.
  return (root as ShadowRoot).ownerDocument;
}

/** Visible-ish text used for link text (Selenium compares trimmed rendered text). */
export function linkTextOf(el: Element): string {
  const inner = (el as Partial<HTMLElement>).innerText;
  const raw = typeof inner === 'string' ? inner : el.textContent;
  return raw.slice(0, 2000).replace(/\s+/g, ' ').trim();
}

/** XPath string-value with normalize-space() semantics (collapses only space, tab, CR, LF). */
export function xpathNormalizedText(el: Element): string {
  return el.textContent
    .slice(0, 2000)
    .replace(/[ \t\r\n]+/g, ' ')
    .trim();
}

function count(haystack: string, needle: string): number {
  let n = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    n += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return n;
}

const EXPENSIVE_AXES = /\b(?:following|preceding|ancestor|descendant)(?:-or-self)?::/;

/**
 * Static complexity limits for expressions (defence against pathological queries such as
 * `//*[following::*]`, which are quadratic and cannot be interrupted once started).
 * Returns a reason when the expression is rejected.
 */
export function complexityProblem(
  strategy: LocatorStrategy,
  expression: string,
): string | undefined {
  if (expression.length > LOCATOR_LIMITS.maxExpressionChars) {
    return `Expression is longer than ${LOCATOR_LIMITS.maxExpressionChars} characters.`;
  }
  if (strategy === 'css') {
    const functions = (expression.match(/:[a-z-]{1,30}\(/gi) ?? []).length;
    if (functions > LOCATOR_LIMITS.maxCssPseudoFunctions) {
      return `At most ${LOCATOR_LIMITS.maxCssPseudoFunctions} functional pseudo-classes are allowed.`;
    }
    if (count(expression.toLowerCase(), ':has(') > 1) return 'At most one :has() is allowed.';
    return undefined;
  }
  if (strategy !== 'xpath') return undefined;

  if (count(expression, '//') > LOCATOR_LIMITS.maxXPathDescendantSteps) {
    return `At most ${LOCATOR_LIMITS.maxXPathDescendantSteps} '//' steps are allowed.`;
  }
  if (count(expression, '[') > LOCATOR_LIMITS.maxPredicates) {
    return `At most ${LOCATOR_LIMITS.maxPredicates} predicates are allowed.`;
  }
  // Inside predicates: no descendant searches and no long axes (quadratic patterns).
  let depth = 0;
  let quote: string | null = null;
  let predicateText = '';
  let maxDepth = 0;
  for (const char of expression) {
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === '[') {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
      continue;
    }
    if (char === ']') {
      depth = Math.max(0, depth - 1);
      predicateText += ' ';
      continue;
    }
    if (depth > 0) predicateText += char;
  }
  if (quote) return 'Unterminated string literal.';
  if (maxDepth > 3) return 'Predicates may be nested at most 3 levels deep.';
  if (predicateText.includes('//') || EXPENSIVE_AXES.test(predicateText)) {
    return "Predicates may not contain '//' or following/preceding/ancestor/descendant axes.";
  }
  // following:: / preceding:: outside predicates must start from a filtered step: `...]/following::`.
  const longAxis = /(^|.)\/(?:following|preceding)::/g;
  let match: RegExpExecArray | null;
  let longAxes = 0;
  while ((match = longAxis.exec(expression)) !== null) {
    longAxes += 1;
    if (match[1] !== ']') {
      return 'following:: / preceding:: must follow a step with a predicate, e.g. //label[...]/following::input[1].';
    }
  }
  if (longAxes > 2) return 'At most 2 following::/preceding:: axes are allowed.';
  return undefined;
}

interface RawResult {
  elements: ArrayLike<Element>;
}

function query(root: QueryRoot, strategy: LocatorStrategy, expression: string): RawResult {
  switch (strategy) {
    case 'css':
      return { elements: root.querySelectorAll(expression) };
    case 'id':
      return { elements: root.querySelectorAll(`[id=${cssString(expression)}]`) };
    case 'name':
      return { elements: root.querySelectorAll(`[name=${cssString(expression)}]`) };
    case 'className':
      if (/\s/.test(expression)) {
        throw new LocatorError(
          'LOCATOR_INVALID_EXPRESSION',
          'className accepts a single class (compound class names are not permitted).',
        );
      }
      return { elements: root.querySelectorAll(`.${cssIdent(expression)}`) };
    case 'linkText':
    case 'partialLinkText': {
      const links = Array.from(root.querySelectorAll('a'));
      const wanted = expression.trim();
      return {
        elements: links.filter((a) => {
          const text = linkTextOf(a);
          return strategy === 'linkText' ? text === wanted : text.includes(wanted);
        }),
      };
    }
    case 'xpath': {
      const doc = documentOf(root);
      const result = doc.evaluate(expression, root, null, ORDERED_NODE_SNAPSHOT_TYPE, null);
      const elements: Element[] = [];
      for (let i = 0; i < result.snapshotLength; i += 1) {
        const node = result.snapshotItem(i);
        if (node?.nodeType !== 1) {
          throw new LocatorError(
            'LOCATOR_INVALID_EXPRESSION',
            'XPath must select elements (it selected text, attribute or other nodes).',
          );
        }
        elements.push(node as Element);
      }
      return { elements };
    }
  }
}

class LocatorError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function uniquenessOf(n: number): Uniqueness {
  if (n === 0) return 'no-match';
  return n === 1 ? 'unique' : 'multiple';
}

export interface EvaluateOptions {
  /**
   * false = syntax-check EXPENSIVE queries without running them (result: "not measured").
   * Used for pasted HTML in jsdom, whose XPath and :nth-* / :has() matching are super-linear.
   */
  measureExpensive?: boolean;
  /** Shown to the user when a query is not measured. */
  skipReason?: string;
}

/** Queries whose cost in jsdom grows super-linearly with document / sibling size. */
export function isExpensiveQuery(strategy: LocatorStrategy, expression: string): boolean {
  if (strategy === 'xpath') return true;
  return strategy === 'css' && /:(?:nth-|has\()/i.test(expression);
}

/** Parses a CSS selector without matching it against the document. */
export function cssSyntaxError(doc: Document, selector: string): string | undefined {
  try {
    doc.createDocumentFragment().querySelector(selector);
    return undefined;
  } catch {
    return 'Invalid CSS selector.';
  }
}

/** Compiles an XPath without evaluating it. Returns an error message when invalid. */
export function xpathSyntaxError(doc: Document, expression: string): string | undefined {
  try {
    doc.createExpression(expression, null);
    return undefined;
  } catch {
    return 'Invalid XPath expression.';
  }
}

export function evaluateLocator(
  root: QueryRoot,
  input: LocatorInput,
  target?: Element | null,
  options: EvaluateOptions = {},
): EvaluationOutcome {
  const base = { strategy: input.strategy, expression: input.expression };
  const failure = (code: ErrorCode, error: string, syntaxValid: boolean): EvaluationOutcome => ({
    evaluation: {
      ...base,
      syntaxValid,
      uniqueness: 'unknown',
      intendedElement: 'not-checked',
      validation: 'failed',
      errorCode: code,
      error: error.slice(0, 300),
    },
    matches: [],
  });

  const problem = complexityProblem(input.strategy, input.expression);
  if (problem) return failure('LOCATOR_TOO_COMPLEX', problem, false);
  if (isShadowQueryRoot(root) && SHADOW_INCOMPATIBLE.has(input.strategy)) {
    return failure(
      'LOCATOR_NOT_APPLICABLE',
      `${input.strategy} cannot be used inside a shadow root (Selenium supports CSS-based strategies only).`,
      true,
    );
  }

  if (options.measureExpensive === false && isExpensiveQuery(input.strategy, input.expression)) {
    const doc = documentOf(root);
    const syntax =
      input.strategy === 'xpath'
        ? xpathSyntaxError(doc, input.expression)
        : cssSyntaxError(doc, input.expression);
    if (syntax) return failure('LOCATOR_INVALID_EXPRESSION', syntax, false);
    return {
      evaluation: {
        ...base,
        syntaxValid: true,
        uniqueness: 'unknown',
        intendedElement: 'not-checked',
        validation: 'syntax-validated',
        error: (options.skipReason ?? 'Syntax checked; match count not measured.').slice(0, 300),
      },
      matches: [],
    };
  }

  let raw: RawResult;
  try {
    raw = query(root, input.strategy, input.expression);
  } catch (err) {
    if (err instanceof LocatorError) return failure(err.code, err.message, false);
    return failure(
      'LOCATOR_INVALID_EXPRESSION',
      input.strategy === 'xpath' ? 'Invalid XPath expression.' : 'Invalid CSS selector.',
      false,
    );
  }

  const total = raw.elements.length;
  const capped = total > LOCATOR_LIMITS.maxCountedMatches;
  const matchCount = Math.min(total, LOCATOR_LIMITS.maxCountedMatches);
  const matches: Element[] = [];
  let targetFound = false;
  const scan = Math.min(total, LOCATOR_LIMITS.maxCountedMatches);
  for (let i = 0; i < scan; i += 1) {
    const el = raw.elements[i];
    if (!el) continue;
    if (matches.length < LOCATOR_LIMITS.maxHighlights) matches.push(el);
    if (target && el === target) targetFound = true;
  }

  const uniqueness = uniquenessOf(total);
  let intendedElement: IntendedElement = 'not-checked';
  if (target) {
    if (!targetFound) intendedElement = 'mismatch';
    else intendedElement = total === 1 ? 'verified' : 'among-matches';
  }
  let validation: LocatorValidationState = 'dom-validated';
  if (total === 0 || intendedElement === 'mismatch') validation = 'failed';
  else if (intendedElement === 'verified') validation = 'intended-element-verified';

  return {
    evaluation: {
      ...base,
      syntaxValid: true,
      matchCount,
      ...(capped ? { countCapped: true } : {}),
      uniqueness,
      intendedElement,
      validation,
      ...(total === 0 ? { error: 'No element matches this locator in the current DOM.' } : {}),
    },
    matches,
  };
}
