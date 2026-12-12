import { useState } from 'react';
import {
  DOM_LIMITS,
  GenerateLocatorsResponseSchema,
  type GenerateLocatorsResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import type { IncomingElement } from '../state/useInspection';
import { StatusLine, type Status } from './StatusLine';

/**
 * Manual HTML/DOM input (architecture §4.1, decision 23). The companion parses it in an inert
 * jsdom, extracts the element(s) and generates + measures locators against that HTML.
 */
export function ManualHtmlPanel({
  onAdd,
}: {
  onAdd: (elements: IncomingElement[]) => void;
}): React.JSX.Element {
  const [html, setHtml] = useState('');
  const [selector, setSelector] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [result, setResult] = useState<GenerateLocatorsResponse | null>(null);

  const onAnalyse = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    setResult(null);
    const trimmed = selector.trim();
    const res = await apiRequest('/locators/generate', GenerateLocatorsResponseSchema, {
      method: 'POST',
      // Without a selector, analyse the first top-level element of the fragment.
      body: trimmed ? { html, selector: trimmed } : { html, selector: 'body > *', maxResults: 1 },
    });
    if (!res.ok || !res.data) {
      setStatus({
        kind: 'error',
        code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        text: res.ok ? 'Empty response' : res.message,
      });
      return;
    }
    setResult(res.data);
    setStatus({
      kind: 'success',
      text: `Matched ${res.data.matchCount} element(s)${res.data.truncated ? `, showing ${res.data.returnedCount}` : ''}. Locators were measured against the pasted HTML.`,
    });
  };

  return (
    <section className="card" aria-labelledby="manual-heading">
      <h2 id="manual-heading">Manual HTML input</h2>
      <p className="muted small">
        Paste an HTML fragment. Scripts in it are never executed. Requires a paired companion.
      </p>
      <label className="field">
        <span>HTML</span>
        <textarea
          value={html}
          maxLength={DOM_LIMITS.maxHtmlChars}
          rows={5}
          spellCheck={false}
          onChange={(e) => {
            setHtml(e.target.value);
          }}
        />
      </label>
      <label className="field">
        <span>CSS selector of the element (optional: first element if empty)</span>
        <input
          type="text"
          value={selector}
          maxLength={DOM_LIMITS.maxSelectorChars}
          spellCheck={false}
          placeholder="#loginBtn"
          onChange={(e) => {
            setSelector(e.target.value);
          }}
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={html.trim().length === 0}
          onClick={() => void onAnalyse()}
        >
          Analyse HTML
        </button>
        {result && result.results.length > 0 && (
          <button
            type="button"
            onClick={() => {
              onAdd(result.results.map((r) => ({ element: r.element, locators: r.locators })));
              setResult(null);
              setStatus({
                kind: 'success',
                text: `Added ${result.results.length} element(s) to the selection.`,
              });
            }}
          >
            Add {result.results.length} to selection
          </button>
        )}
      </div>
      <StatusLine status={status} />
      {result && result.warnings.length > 0 && (
        <ul className="warnings small">
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
