import { randomUUID } from 'node:crypto';
import {
  DOM_LIMITS,
  LOCATOR_LIMITS,
  evaluateLocator,
  extractElement,
  isExpensiveQuery,
  generateLocators,
  type GenerateLocatorsRequest,
  type GenerateLocatorsResponse,
  type ValidateLocatorsRequest,
  type ValidateLocatorsResponse,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { selectAll, withInertDocument } from '../dom/inert-html.js';

export interface LocatorDeps {
  now: () => Date;
  newId?: () => string;
  /** Monotonic clock in ms for time budgets (default performance.now). */
  clock?: () => number;
}

function skipReason(elementCount: number): string {
  return (
    `Not measured: XPath and :nth-*/:has() CSS are only evaluated on pasted HTML up to ` +
    `${LOCATOR_LIMITS.maxSlowQueryDocumentElements} elements (this one has ${elementCount}). ` +
    'Syntax was checked; test it on the live page for a real match count.'
  );
}

const PASTED_NOTE = 'Measured against pasted HTML, not a live page: re-check on the real page.';

/** Generates, measures and ranks locators for elements of pasted HTML. */
export function generateForHtml(
  request: GenerateLocatorsRequest,
  deps: LocatorDeps,
): GenerateLocatorsResponse {
  const newId = deps.newId ?? randomUUID;
  const clock = deps.clock ?? (() => performance.now());
  return withInertDocument(request.html, (document, elementCount) => {
    const measureExpensive = elementCount <= LOCATOR_LIMITS.maxSlowQueryDocumentElements;
    const matches = selectAll(document, request.selector, 'selector', elementCount);
    if (matches.length === 0) {
      throw new AppError(
        422,
        'LOCATOR_TARGET_NOT_FOUND',
        'selector matched no element in the HTML',
      );
    }
    const max = request.maxResults ?? LOCATOR_LIMITS.maxGenerateResults;
    const returned = matches.slice(0, max);
    const now = deps.now();
    const requestStarted = clock();
    const results = returned.map((el) => {
      const captureId = newId();
      const element = extractElement(el, {
        source: 'manual-html',
        captureId,
        now,
        includeBoundingBox: false,
      });
      const locators = generateLocators(el, {
        captureId,
        context: 'manual-html',
        now,
        clock,
        // One budget for the whole request: later elements get what is left.
        budgetMs: Math.max(0, LOCATOR_LIMITS.companionBudgetMs - (clock() - requestStarted)),
        measureExpensive,
        ...(measureExpensive ? {} : { skipReason: skipReason(elementCount) }),
      });
      return {
        element,
        locators: { ...locators, notes: [...locators.notes, PASTED_NOTE].slice(0, 10) },
      };
    });
    const warnings: string[] = [];
    const truncated = matches.length > returned.length;
    if (truncated) {
      warnings.push(`Only the first ${returned.length} of ${matches.length} matches are returned.`);
    }
    return {
      matchCount: matches.length,
      returnedCount: results.length,
      truncated,
      results,
      warnings: warnings.slice(0, DOM_LIMITS.maxWarnings),
    };
  });
}

/** Measures user-supplied locators against pasted HTML (and an optional intended element). */
export function validateForHtml(
  request: ValidateLocatorsRequest,
  deps: Pick<LocatorDeps, 'clock'> = {},
): ValidateLocatorsResponse {
  const clock = deps.clock ?? (() => performance.now());
  return withInertDocument(request.html, (document, elementCount) => {
    const warnings: string[] = [PASTED_NOTE];
    let target: Element | undefined;
    let targetMatchCount: number | undefined;
    if (request.targetSelector !== undefined) {
      const targets = selectAll(document, request.targetSelector, 'targetSelector', elementCount);
      targetMatchCount = targets.length;
      if (targets.length === 0) {
        throw new AppError(
          422,
          'LOCATOR_TARGET_NOT_FOUND',
          'targetSelector matched no element in the HTML',
        );
      }
      target = targets[0];
      if (targets.length > 1) {
        warnings.push(
          `targetSelector matched ${targets.length} elements; the first one is the intended element.`,
        );
      }
    }
    const tooLarge = elementCount > LOCATOR_LIMITS.maxSlowQueryDocumentElements;
    let expensiveMs = 0;
    const results = request.locators.map((locator) => {
      if (!isExpensiveQuery(locator.strategy, locator.expression)) {
        return evaluateLocator(document, locator, target).evaluation;
      }
      const overBudget = expensiveMs > LOCATOR_LIMITS.validateExpensiveBudgetMs;
      if (tooLarge || overBudget) {
        return evaluateLocator(document, locator, target, {
          measureExpensive: false,
          skipReason: tooLarge
            ? skipReason(elementCount)
            : 'Not measured: the time budget of this request was used up. Syntax was checked; send fewer XPath / :nth-* locators per request.',
        }).evaluation;
      }
      const started = clock();
      const evaluation = evaluateLocator(document, locator, target).evaluation;
      expensiveMs += clock() - started;
      return evaluation;
    });
    if (tooLarge && request.locators.some((l) => isExpensiveQuery(l.strategy, l.expression))) {
      warnings.push(skipReason(elementCount));
    }
    return {
      ...(targetMatchCount !== undefined ? { targetMatchCount } : {}),
      results,
      warnings: warnings.slice(0, DOM_LIMITS.maxWarnings),
    };
  });
}
