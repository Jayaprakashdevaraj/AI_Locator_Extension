import type {
  IntendedElement,
  Level,
  LevelOrUnknown,
  LocatorBasis,
  ScoreComponent,
  ScoreDimension,
  Uniqueness,
} from '../schemas/locators.js';

/**
 * Explainable weighted scoring (architecture §7.4). The weights are a starting heuristic, not a
 * scientific guarantee, and hard failures are never hidden by a good score.
 */
export const SCORE_WEIGHTS: Readonly<Record<ScoreDimension, number>> = Object.freeze({
  uniqueness: 30,
  stability: 25,
  readability: 15,
  maintainability: 15,
  relationship: 10,
  dynamicRisk: 5,
});

/** Hard caps applied after weighting. */
export const SCORE_CAPS = Object.freeze({ multiple: 40, unknown: 50, mismatch: 10 });

const BASIS_STABILITY: Readonly<Record<LocatorBasis, number>> = {
  'test-attribute': 1,
  id: 0.9,
  name: 0.8,
  aria: 0.75,
  label: 0.7,
  'link-text': 0.65,
  text: 0.6,
  attribute: 0.6,
  relationship: 0.6,
  class: 0.45,
  custom: 0.5,
  positional: 0.2,
  absolute: 0.05,
};

const BASIS_RELATIONSHIP: Readonly<Record<LocatorBasis, number>> = {
  'test-attribute': 1,
  id: 1,
  name: 1,
  aria: 1,
  'link-text': 1,
  text: 1,
  attribute: 1,
  class: 0.9,
  label: 0.75,
  relationship: 0.7,
  custom: 0.5,
  positional: 0.25,
  absolute: 0,
};

const BASIS_LABEL: Readonly<Record<LocatorBasis, string>> = {
  'test-attribute': 'dedicated test attribute',
  id: 'element id',
  name: 'name attribute',
  aria: 'accessible label',
  label: 'associated <label> text',
  'link-text': 'link text',
  text: 'visible text',
  attribute: 'descriptive attribute',
  relationship: 'stable ancestor + own attribute',
  class: 'class name',
  custom: 'user-supplied locator',
  positional: 'DOM position (nth-of-type)',
  absolute: 'absolute DOM path',
};

export interface ScoreInput {
  basis: LocatorBasis;
  expression: string;
  uniqueness: Uniqueness;
  matchCount?: number;
  intendedElement: IntendedElement;
  dynamicRisk: LevelOrUnknown;
  /** Evaluation failed (invalid / not applicable). */
  failed: boolean;
}

export interface ScoreResult {
  score: number;
  breakdown: ScoreComponent[];
  stability: LevelOrUnknown;
  readability: Level;
  maintainability: Level;
  rationale: string[];
}

function level(value: number): Level {
  if (value >= 0.75) return 'high';
  return value >= 0.45 ? 'medium' : 'low';
}

/** Rough count of navigation steps (combinators / path separators). */
export function stepCount(expression: string): number {
  const xpathSteps = expression.split(/\/+/).filter((s) => s.trim().length > 0).length;
  const cssSteps = expression
    .replace(/\[[^\]]*\]/g, '')
    .split(/\s*[>+~]\s*|\s+/)
    .filter((s) => s.length > 0).length;
  return expression.startsWith('/') || expression.startsWith('(') ? xpathSteps : cssSteps;
}

function uniquenessValue(uniqueness: Uniqueness, matchCount?: number): number {
  switch (uniqueness) {
    case 'unique':
      return 1;
    case 'multiple':
      return (matchCount ?? 3) === 2 ? 0.25 : 0.1;
    default:
      return 0;
  }
}

function readabilityValue(expression: string, basis: LocatorBasis): number {
  const length = expression.length;
  let value = length <= 30 ? 1 : length <= 60 ? 0.7 : length <= 100 ? 0.4 : 0.2;
  if (basis === 'positional' || basis === 'absolute') value = Math.max(0, value - 0.3);
  return value;
}

function maintainabilityValue(expression: string, basis: LocatorBasis): number {
  if (basis === 'absolute') return 0;
  const steps = stepCount(expression);
  let value = steps <= 1 ? 1 : steps === 2 ? 0.75 : steps === 3 ? 0.5 : 0.25;
  if (basis === 'positional') value = Math.min(value, 0.2);
  return value;
}

function dynamicValue(risk: LevelOrUnknown): number {
  switch (risk) {
    case 'low':
      return 1;
    case 'medium':
      return 0.5;
    case 'high':
      return 0;
    case 'unknown':
      return 0.5;
  }
}

export function scoreLocator(input: ScoreInput): ScoreResult {
  let stabilityValue = BASIS_STABILITY[input.basis];
  if (input.dynamicRisk === 'high') stabilityValue *= 0.2;
  else if (input.dynamicRisk === 'medium') stabilityValue *= 0.6;

  const values: Record<ScoreDimension, number> = {
    uniqueness: uniquenessValue(input.uniqueness, input.matchCount),
    stability: stabilityValue,
    readability: readabilityValue(input.expression, input.basis),
    maintainability: maintainabilityValue(input.expression, input.basis),
    relationship: BASIS_RELATIONSHIP[input.basis],
    dynamicRisk: dynamicValue(input.dynamicRisk),
  };

  const breakdown: ScoreComponent[] = (Object.keys(SCORE_WEIGHTS) as ScoreDimension[]).map(
    (dimension) => {
      const weight = SCORE_WEIGHTS[dimension];
      const value = Math.round(values[dimension] * 100) / 100;
      return { dimension, weight, value, points: Math.round(weight * value * 10) / 10 };
    },
  );
  let score = Math.round(breakdown.reduce((sum, c) => sum + c.points, 0));

  const pts = (d: ScoreDimension): string => {
    const c = breakdown.find((b) => b.dimension === d);
    return c ? `${c.points}/${c.weight}` : '';
  };
  const rationale: string[] = [];
  const countText =
    input.matchCount === undefined
      ? 'match count not measured'
      : `${input.matchCount} match${input.matchCount === 1 ? '' : 'es'} in the current DOM`;
  rationale.push(`Uniqueness ${pts('uniqueness')}: ${countText}.`);
  rationale.push(
    `Stability ${pts('stability')}: based on ${BASIS_LABEL[input.basis]} — an estimate from a single DOM snapshot, not proven.`,
  );
  rationale.push(
    `Readability ${pts('readability')}: ${input.expression.length} characters${
      input.basis === 'positional' || input.basis === 'absolute' ? ', uses positions' : ''
    }.`,
  );
  rationale.push(
    `Maintainability ${pts('maintainability')}: ${stepCount(input.expression)} navigation step(s).`,
  );
  rationale.push(`DOM relationship ${pts('relationship')}: ${BASIS_LABEL[input.basis]}.`);
  rationale.push(`Dynamic-attribute risk ${pts('dynamicRisk')}: ${input.dynamicRisk}.`);

  // Hard rules: a good weighted score must never hide these.
  if (input.failed) {
    score = 0;
    rationale.push('Score 0: the locator could not be evaluated.');
  } else if (input.uniqueness === 'no-match') {
    score = 0;
    rationale.push('Score 0: matches nothing in the current DOM (not usable).');
  } else if (input.intendedElement === 'mismatch') {
    score = Math.min(score, SCORE_CAPS.mismatch);
    rationale.push(
      `Capped at ${SCORE_CAPS.mismatch}: it does not resolve to the selected element.`,
    );
  } else if (input.uniqueness === 'multiple') {
    score = Math.min(score, SCORE_CAPS.multiple);
    rationale.push(`Capped at ${SCORE_CAPS.multiple}: ambiguous, matches more than one element.`);
  } else if (input.uniqueness === 'unknown') {
    score = Math.min(score, SCORE_CAPS.unknown);
    rationale.push(`Capped at ${SCORE_CAPS.unknown}: uniqueness not measured.`);
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    breakdown,
    stability: level(stabilityValue),
    readability: level(values.readability),
    maintainability: level(values.maintainability),
    rationale,
  };
}
