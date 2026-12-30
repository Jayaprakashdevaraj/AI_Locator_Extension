import { useState } from 'react';
import {
  LLM_LIMITS,
  ParseInstructionResponseSchema,
  PreviewResponseSchema,
  type ParseInstructionResponse,
  type PreviewResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import type { InspectionApi } from '../state/useInspection';
import { StatusLine, type Status } from './StatusLine';

/**
 * Natural-language instruction -> validated step plan.
 * Flow: Preview (nothing leaves the machine) -> user reviews destination, payload and cost ->
 * Send, which consents to exactly the destinations shown in the preview.
 */
export function InstructionPanel({ api }: { api: InspectionApi }): React.JSX.Element {
  const [instruction, setInstruction] = useState('');
  const [allowFallback, setAllowFallback] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [result, setResult] = useState<ParseInstructionResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const synced = api.items.filter(
    (i): i is typeof i & { elementId: string } => i.elementId !== undefined,
  );
  const inspectionId = api.sync.state === 'ok' ? api.sync.inspectionId : null;
  const elementIds = synced.map((i) => i.elementId).slice(0, LLM_LIMITS.maxElementsPerParse);
  const ready = inspectionId !== null && elementIds.length > 0 && instruction.trim().length > 0;

  const body = () => ({
    instruction: instruction.trim(),
    inspectionId,
    elementIds,
    allowFallback,
  });

  const fail = (code: string, text: string): void => {
    setStatus({ kind: 'error', code, text });
  };

  const runPreview = async (): Promise<void> => {
    setResult(null);
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/ai/preview', PreviewResponseSchema, {
      method: 'POST',
      body: body(),
    });
    if (!res.ok || !res.data) {
      setPreview(null);
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setPreview(res.data);
    setStatus({ kind: 'idle' });
  };

  const send = async (): Promise<void> => {
    if (!preview) return;
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/ai/instructions/parse', ParseInstructionResponseSchema, {
      method: 'POST',
      body: { ...body(), consent: preview.consentTemplate },
      timeoutMs: 600_000,
    });
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setResult(res.data);
    setPreview(null);
    setStatus({
      kind: 'success',
      text: `Plan from ${res.data.servedBy.provider}/${res.data.servedBy.model} — $${res.data.usage.costUsd.toFixed(5)}.`,
    });
  };

  const labelOf = (elementId: string | null): string => {
    if (elementId === null) return '—';
    const item = synced.find((i) => i.elementId === elementId);
    if (!item) return elementId.slice(0, 8);
    const e = item.element;
    return `<${e.tagName}> ${e.accessibleName ?? e.visibleText ?? e.attributes.id ?? ''}`.trim();
  };

  return (
    <section className="card" aria-labelledby="instruction-heading">
      <h2 id="instruction-heading">Instruction</h2>
      <label className="field">
        <span>
          What should the test do? (uses the {elementIds.length} synced selected element(s))
        </span>
        <textarea
          rows={3}
          maxLength={LLM_LIMITS.maxInstructionChars}
          placeholder="e.g. Log in with a valid user and check that the dashboard greeting is shown"
          value={instruction}
          onChange={(e) => {
            setInstruction(e.target.value);
            setPreview(null);
          }}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={allowFallback}
          onChange={(e) => {
            setAllowFallback(e.target.checked);
            setPreview(null);
          }}
        />
        Allow fallback to my secondary provider for this request
      </label>
      {inspectionId === null && (
        <p className="muted small">
          Select elements while the companion is paired (sync must be on).
        </p>
      )}
      <div className="row">
        <button type="button" disabled={!ready} onClick={() => void runPreview()}>
          Preview
        </button>
      </div>

      {preview && (
        <div className="details">
          <h3>Before sending</h3>
          <p className="small">
            Destination: <strong>{preview.primary.provider}</strong> /{' '}
            <code>{preview.primary.model}</code> via{' '}
            <code>{preview.primary.endpointHost ?? 'offline mock'}</code>
            {!preview.primary.keyConfigured && <span className="badge badge-err">no key</span>}
          </p>
          {preview.fallback && (
            <p className="small">
              Fallback if it fails: <strong>{preview.fallback.provider}</strong> /{' '}
              <code>{preview.fallback.model}</code> via{' '}
              <code>{preview.fallback.endpointHost ?? 'offline mock'}</code>
            </p>
          )}
          <p className="small">
            ≈{preview.estimate.inputTokens} input tokens, up to {preview.estimate.maxOutputTokens}{' '}
            output tokens — at most <strong>${preview.estimate.maxCostUsd.toFixed(5)}</strong>.
          </p>
          {preview.redactions.instruction.length > 0 && (
            <p className="small muted">
              Masked in your instruction: {preview.redactions.instruction.join(', ')}
            </p>
          )}
          {preview.budget.warnings.map((w) => (
            <p key={w} className="status status-error small">
              {w}
            </p>
          ))}
          {preview.budget.allowed === false && (
            <p className="status status-error small">This request would exceed a budget limit.</p>
          )}
          <details>
            <summary className="small">Exact text that will be sent</summary>
            <pre className="locator-expr small">{preview.payload.user}</pre>
          </details>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={preview.budget.allowed === false}
              onClick={() => void send()}
            >
              Send to {preview.primary.provider}
            </button>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="details">
          <h3>Plan</h3>
          <p className="small">{result.plan.summary}</p>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Action</th>
                <th>Element</th>
                <th>Value / data</th>
              </tr>
            </thead>
            <tbody>
              {result.plan.steps.map((s) => (
                <tr key={s.index} title={s.description}>
                  <td>{s.index}</td>
                  <td>{s.action}</td>
                  <td>{labelOf(s.elementId)}</td>
                  <td>{s.value ?? (s.dataKey ? `<${s.dataKey}>` : '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.plan.assumptions.length > 0 && (
            <>
              <h3>Assumptions</h3>
              <ul className="small">
                {result.plan.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </>
          )}
          {result.plan.clarifications.length > 0 && (
            <>
              <h3>Questions</h3>
              <ul className="small">
                {result.plan.clarifications.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </>
          )}
          {result.warnings.map((w) => (
            <p key={w} className="status small">
              {w}
            </p>
          ))}
          <p className="muted small">Code generation from this plan arrives in Phase 4.</p>
        </div>
      )}
      <StatusLine status={status} />
    </section>
  );
}
