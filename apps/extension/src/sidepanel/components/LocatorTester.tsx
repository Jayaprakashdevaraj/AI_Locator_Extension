import { useState } from 'react';
import {
  LOCATOR_LIMITS,
  LOCATOR_STRATEGIES,
  type LocatorEvaluation,
  type LocatorStrategy,
} from '@ai-locator/shared';
import type { InspectionApi } from '../state/useInspection';
import { StatusLine, type Status } from './StatusLine';

function describe(e: LocatorEvaluation, highlighted: number): Status {
  if (!e.syntaxValid || e.errorCode) {
    return {
      kind: 'error',
      code: e.errorCode ?? 'LOCATOR_INVALID_EXPRESSION',
      text: e.error ?? 'Invalid locator.',
    };
  }
  const count = `${e.matchCount ?? 0}${e.countCapped ? '+' : ''} match(es).`;
  const shown = highlighted > 0 ? ` ${highlighted} highlighted on the page for a few seconds.` : '';
  switch (e.intendedElement) {
    case 'mismatch':
      return {
        kind: 'error',
        code: 'WRONG_ELEMENT',
        text: `${count} It does NOT resolve to the selected element.${shown}`,
      };
    case 'among-matches':
      return {
        kind: 'error',
        code: 'AMBIGUOUS',
        text: `${count} The selected element is one of them.${shown}`,
      };
    case 'verified':
      return { kind: 'success', text: `${count} It resolves to the selected element.${shown}` };
    case 'not-checked':
      if (e.uniqueness === 'unique') return { kind: 'success', text: `${count}${shown}` };
      return {
        kind: 'error',
        code: e.uniqueness === 'no-match' ? 'NO_MATCH' : 'AMBIGUOUS',
        text: `${count}${shown}`,
      };
  }
}

/** Test any locator against the live page. Uses DOM queries only, never code execution. */
export function LocatorTester({ api }: { api: InspectionApi }): React.JSX.Element {
  const [strategy, setStrategy] = useState<LocatorStrategy>('css');
  const [expression, setExpression] = useState('');
  const [target, setTarget] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const liveItems = api.items.filter((i) => i.element.source === 'live-page');

  const onTest = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const result = await api.testLocator(
      { strategy, expression: expression.trim() },
      target || undefined,
    );
    setStatus(
      result.ok
        ? describe(result.data.evaluation, result.data.highlighted)
        : { kind: 'error', code: result.error.code, text: result.error.message },
    );
  };

  return (
    <details className="card">
      <summary>Test a locator on the page</summary>
      <div className="tester">
        <label className="field">
          <span>Strategy</span>
          <select
            value={strategy}
            onChange={(e) => {
              setStrategy(e.target.value as LocatorStrategy);
            }}
          >
            {LOCATOR_STRATEGIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Locator</span>
          <input
            type="text"
            value={expression}
            maxLength={LOCATOR_LIMITS.maxExpressionChars}
            spellCheck={false}
            placeholder="//button[normalize-space()='Login']"
            onChange={(e) => {
              setExpression(e.target.value);
            }}
          />
        </label>
        <label className="field">
          <span>Compare with selected element (optional)</span>
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
            }}
          >
            <option value="">No comparison</option>
            {liveItems.map((i) => (
              <option key={i.element.captureId} value={i.element.captureId}>
                {i.element.tagName}
                {i.element.accessibleName ? ` "${i.element.accessibleName.slice(0, 40)}"` : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={expression.trim().length === 0}
            onClick={() => void onTest()}
          >
            Test
          </button>
          <button type="button" onClick={api.clearTest}>
            Clear highlights
          </button>
        </div>
        <StatusLine status={status} />
      </div>
    </details>
  );
}
