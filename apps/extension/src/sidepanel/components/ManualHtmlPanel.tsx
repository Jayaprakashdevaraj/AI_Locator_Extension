import { useState } from 'react';
import {
  DOM_LIMITS,
  NormalizeDomResponseSchema,
  type NormalizeDomResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import { StatusLine, type Status } from './StatusLine';

/** Manual HTML/DOM input (architecture §4.1, decision 23). Parsed by the companion in an inert jsdom. */
export function ManualHtmlPanel({
  onAdd,
}: {
  onAdd: (result: NormalizeDomResponse) => void;
}): React.JSX.Element {
  const [html, setHtml] = useState('');
  const [selector, setSelector] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [result, setResult] = useState<NormalizeDomResponse | null>(null);

  const onNormalize = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    setResult(null);
    const trimmed = selector.trim();
    const res = await apiRequest('/dom/normalize', NormalizeDomResponseSchema, {
      method: 'POST',
      body: { html, ...(trimmed ? { selector: trimmed } : {}) },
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
      text: `Matched ${res.data.matchCount} element(s)${res.data.truncated ? `, showing ${res.data.returnedCount}` : ''}.`,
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
        <span>CSS selector (optional)</span>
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
          onClick={() => void onNormalize()}
        >
          Analyse HTML
        </button>
        {result && result.elements.length > 0 && (
          <button
            type="button"
            onClick={() => {
              onAdd(result);
              setResult(null);
              setStatus({
                kind: 'success',
                text: `Added ${result.elements.length} element(s) to the selection.`,
              });
            }}
          >
            Add {result.elements.length} to selection
          </button>
        )}
      </div>
      <StatusLine status={status} />
      {result &&
        (result.warnings.length > 0 ||
          result.boundaries.frames.length > 0 ||
          result.boundaries.shadowHosts.length > 0) && (
          <ul className="warnings small">
            {result.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {result.boundaries.frames.length > 0 && (
              <li>{result.boundaries.frames.length} frame boundary(ies) detected.</li>
            )}
            {result.boundaries.shadowHosts.length > 0 && (
              <li>
                Shadow roots:{' '}
                {result.boundaries.shadowHosts
                  .map((h) => `${h.hostTagName}${h.hostId ? `#${h.hostId}` : ''} [${h.mode}]`)
                  .join(', ')}
              </li>
            )}
          </ul>
        )}
    </section>
  );
}
