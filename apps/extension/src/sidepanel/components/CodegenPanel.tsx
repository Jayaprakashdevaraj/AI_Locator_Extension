import { useEffect, useState } from 'react';
import {
  CodegenConventionsSchema,
  CodegenPlanResponseSchema,
  CodegenPlanSchema,
  CodegenResultSchema,
  LLM_LIMITS,
  OUTPUT_FILE_KINDS,
  ParsedExistingCodeSchema,
  PreviewResponseSchema,
  type CodegenConventions,
  type CodegenPlan,
  type CodegenResult,
  type OutputFileKind,
  type ParsedExistingCode,
  type PreviewResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import type { InspectionApi, SelectedItem } from '../state/useInspection';
import { StatusLine, type Status } from './StatusLine';

const CONVENTIONS_KEY = 'codegenConventions';
const OUTPUT_LABEL: Record<OutputFileKind, string> = {
  feature: 'Feature file',
  'page-object': 'Page class',
  'step-definitions': 'Step definitions',
};

/** Selected elements that the companion knows and that have a ranked locator. */
function usableItems(items: SelectedItem[]) {
  return items.flatMap((item) => {
    const best = item.locators?.candidates[0];
    if (!item.elementId || !best) return [];
    const hosts = (item.locators?.shadowHostChain ?? []).map((h) => h.selector ?? '');
    return [
      {
        item,
        elementId: item.elementId,
        locator: { strategy: best.strategy, expression: best.expression },
        shadowHosts: hosts.every((h) => h) ? hosts : [],
      },
    ];
  });
}

function download(path: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = path.split('/').pop() ?? 'generated.txt';
  a.click();
  URL.revokeObjectURL(url);
}

export function CodegenPanel({ api }: { api: InspectionApi }): React.JSX.Element {
  const [instruction, setInstruction] = useState('');
  const [outputs, setOutputs] = useState<OutputFileKind[]>([...OUTPUT_FILE_KINDS]);
  const [conventions, setConventions] = useState<CodegenConventions>(
    CodegenConventionsSchema.parse({}),
  );
  const [existingFiles, setExistingFiles] = useState<{ name: string; content: string }[]>([]);
  const [paste, setPaste] = useState('');
  const [parsed, setParsed] = useState<ParsedExistingCode | null>(null);
  const [allowFallback, setAllowFallback] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [plan, setPlan] = useState<CodegenPlan | null>(null);
  const [planText, setPlanText] = useState('');
  const [result, setResult] = useState<CodegenResult | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  // Conventions are not secret; remember them between sessions.
  useEffect(() => {
    void chrome.storage.local.get(CONVENTIONS_KEY).then((stored) => {
      const parsedConventions = CodegenConventionsSchema.safeParse(stored[CONVENTIONS_KEY]);
      if (parsedConventions.success) setConventions(parsedConventions.data);
    });
  }, []);
  const updateConventions = (next: CodegenConventions): void => {
    setConventions(next);
    setPreview(null);
    if (CodegenConventionsSchema.safeParse(next).success)
      void chrome.storage.local.set({ [CONVENTIONS_KEY]: next });
  };

  const usable = usableItems(api.items).slice(0, LLM_LIMITS.maxElementsPerParse);
  const inspectionId = api.sync.state === 'ok' ? api.sync.inspectionId : null;
  const missing = api.items.length - usable.length;
  const base = () => ({
    inspectionId,
    elements: usable.map(({ elementId, locator, shadowHosts }) => ({
      elementId,
      locator,
      shadowHosts,
    })),
    outputs,
    conventions,
    existing: { files: existingFiles },
  });
  const fail = (code: string, text: string): void => {
    setStatus({ kind: 'error', code, text });
  };

  const addPaste = (): void => {
    if (!paste.trim()) return;
    setExistingFiles((f) => [...f, { name: `pasted-${f.length + 1}.java`, content: paste }]);
    setPaste('');
    setParsed(null);
  };
  const addFiles = async (list: FileList | null): Promise<void> => {
    if (!list) return;
    const files = await Promise.all(
      [...list]
        .slice(0, 20)
        .map(async (f) => ({ name: f.name, content: (await f.text()).slice(0, 100_000) })),
    );
    setExistingFiles((current) => [...current, ...files].slice(0, 20));
    setParsed(null);
  };
  const parseExisting = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/codegen/existing/parse', ParsedExistingCodeSchema, {
      method: 'POST',
      body: { existing: { files: existingFiles } },
    });
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setParsed(res.data);
    setStatus({ kind: 'idle' });
  };

  const runPreview = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/codegen/preview', PreviewResponseSchema, {
      method: 'POST',
      body: { ...base(), instruction: instruction.trim(), allowFallback },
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

  const generate = async (): Promise<void> => {
    if (!preview) return;
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/codegen/plan', CodegenPlanResponseSchema, {
      method: 'POST',
      body: {
        ...base(),
        instruction: instruction.trim(),
        allowFallback,
        consent: preview.consentTemplate,
      },
      timeoutMs: 600_000,
    });
    setPreview(null);
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setPlan(res.data.plan);
    setPlanText(JSON.stringify(res.data.plan, null, 2));
    setResult(res.data.result);
    setStatus({
      kind: 'success',
      text: `Generated by ${res.data.servedBy.provider}/${res.data.servedBy.model} — $${res.data.usage.costUsd.toFixed(5)}.`,
    });
  };

  /** Re-render an edited plan locally in the companion: no AI call, no cost. */
  const rerender = async (): Promise<void> => {
    let edited: unknown;
    try {
      edited = JSON.parse(planText);
    } catch {
      fail('VALIDATION_INVALID_JSON', 'The plan is not valid JSON.');
      return;
    }
    const check = CodegenPlanSchema.safeParse(edited);
    if (!check.success) {
      fail(
        'VALIDATION_INVALID_REQUEST',
        check.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; '),
      );
      return;
    }
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/codegen/render', CodegenResultSchema, {
      method: 'POST',
      body: { ...base(), plan: check.data },
    });
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setPlan(check.data);
    setResult(res.data);
    setStatus({ kind: 'success', text: 'Re-rendered from the edited plan (no AI call).' });
  };

  const ready =
    inspectionId !== null &&
    usable.length > 0 &&
    instruction.trim().length > 0 &&
    outputs.length > 0;
  const driver = conventions.driver;

  return (
    <section className="card" aria-labelledby="codegen-heading">
      <h2 id="codegen-heading">Generate code (Selenium Java + Cucumber)</h2>

      <fieldset className="row">
        {OUTPUT_FILE_KINDS.map((kind) => (
          <label key={kind} className="check">
            <input
              type="checkbox"
              checked={outputs.includes(kind)}
              onChange={(e) => {
                setOutputs((o) => (e.target.checked ? [...o, kind] : o.filter((k) => k !== kind)));
                setPreview(null);
              }}
            />
            {OUTPUT_LABEL[kind]}
          </label>
        ))}
      </fieldset>

      <p className="muted small">
        Uses {usable.length} selected element(s) with their top-ranked locator.
        {missing > 0 ? ` ${missing} element(s) without a synced locator are left out.` : ''}
      </p>

      <label className="field">
        <span>Instruction</span>
        <textarea
          rows={3}
          maxLength={LLM_LIMITS.maxInstructionChars}
          placeholder="e.g. Generate positive and negative login scenarios with a Scenario Outline; check the error message"
          value={instruction}
          onChange={(e) => {
            setInstruction(e.target.value);
            setPreview(null);
          }}
        />
      </label>

      <details>
        <summary className="small">Project conventions</summary>
        <label className="field">
          <span>Pages package</span>
          <input
            type="text"
            value={conventions.pagesPackage}
            onChange={(e) => {
              updateConventions({ ...conventions, pagesPackage: e.target.value });
            }}
          />
        </label>
        <label className="field">
          <span>Steps package</span>
          <input
            type="text"
            value={conventions.stepsPackage}
            onChange={(e) => {
              updateConventions({ ...conventions, stepsPackage: e.target.value });
            }}
          />
        </label>
        <label className="field">
          <span>Locator style</span>
          <select
            value={conventions.locatorStyle}
            onChange={(e) => {
              updateConventions({
                ...conventions,
                locatorStyle: e.target.value as CodegenConventions['locatorStyle'],
              });
            }}
          >
            <option value="by">By fields + explicit waits</option>
            <option value="page-factory">PageFactory @FindBy</option>
          </select>
        </label>
        <label className="field">
          <span>WebDriver access</span>
          <select
            value={driver.mode}
            onChange={(e) => {
              updateConventions({
                ...conventions,
                driver:
                  e.target.value === 'pico-container'
                    ? {
                        mode: 'pico-container',
                        holderClass: 'com.example.support.DriverContext',
                        getter: 'getDriver',
                      }
                    : {
                        mode: 'static-accessor',
                        accessorClass: 'com.example.support.DriverManager',
                        getter: 'getDriver',
                      },
              });
            }}
          >
            <option value="pico-container">PicoContainer-injected holder class</option>
            <option value="static-accessor">Static accessor class</option>
          </select>
        </label>
        <label className="field">
          <span>
            {driver.mode === 'pico-container'
              ? 'Holder class (existing)'
              : 'Accessor class (existing)'}
          </span>
          <input
            type="text"
            value={driver.mode === 'pico-container' ? driver.holderClass : driver.accessorClass}
            onChange={(e) => {
              updateConventions({
                ...conventions,
                driver:
                  driver.mode === 'pico-container'
                    ? { ...driver, holderClass: e.target.value }
                    : { ...driver, accessorClass: e.target.value },
              });
            }}
          />
        </label>
        <label className="field">
          <span>Base page class (optional, existing)</span>
          <input
            type="text"
            placeholder="com.example.support.BasePage"
            value={conventions.basePage?.className ?? ''}
            onChange={(e) => {
              const className = e.target.value.trim();
              updateConventions({
                ...conventions,
                basePage: className
                  ? {
                      className,
                      driverField: conventions.basePage?.driverField ?? 'driver',
                      waitField: conventions.basePage?.waitField ?? 'wait',
                    }
                  : null,
              });
            }}
          />
        </label>
        {!CodegenConventionsSchema.safeParse(conventions).success && (
          <p className="status status-error small">
            Check the conventions: packages and classes must be valid Java names.
          </p>
        )}
      </details>

      <details>
        <summary className="small">
          Existing code for reuse ({existingFiles.length} file(s))
        </summary>
        <p className="muted small">
          Paste step definitions, page classes or a base page. They are parsed locally by the
          companion; only step patterns and method names are sent to the AI.
        </p>
        <textarea
          rows={4}
          value={paste}
          placeholder="Paste a .java file…"
          onChange={(e) => {
            setPaste(e.target.value);
          }}
        />
        <div className="row">
          <button type="button" onClick={addPaste}>
            Add pasted code
          </button>
          <label className="file-button">
            Add .java files
            <input
              type="file"
              accept=".java,text/x-java"
              multiple
              onChange={(e) => void addFiles(e.target.files)}
            />
          </label>
          <button
            type="button"
            disabled={existingFiles.length === 0}
            onClick={() => void parseExisting()}
          >
            Check
          </button>
          <button
            type="button"
            disabled={existingFiles.length === 0}
            onClick={() => {
              setExistingFiles([]);
              setParsed(null);
            }}
          >
            Clear
          </button>
        </div>
        {parsed && (
          <p className="small">
            Found {parsed.steps.length} step definition(s) and {parsed.classes.length} class(es)
            {parsed.warnings.length > 0 ? ` — ${parsed.warnings.length} note(s)` : ''}.
          </p>
        )}
      </details>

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
          </p>
          {preview.fallback && (
            <p className="small">
              Fallback: <strong>{preview.fallback.provider}</strong> /{' '}
              <code>{preview.fallback.model}</code>
            </p>
          )}
          <p className="small">
            At most <strong>${preview.estimate.maxCostUsd.toFixed(5)}</strong> (≈
            {preview.estimate.inputTokens} input tokens).
          </p>
          {preview.budget.warnings.map((w) => (
            <p key={w} className="status status-error small">
              {w}
            </p>
          ))}
          <details>
            <summary className="small">Exact text that will be sent</summary>
            <pre className="locator-expr small">{preview.payload.user}</pre>
          </details>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={preview.budget.allowed === false}
              onClick={() => void generate()}
            >
              Generate with {preview.primary.provider}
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
          <h3>Files</h3>
          {result.files.map((f) => (
            <details key={f.path} open>
              <summary className="small">
                <code>{f.path}</code>{' '}
                {f.mode === 'additions' && (
                  <span className="badge badge-warn">add to existing class</span>
                )}
              </summary>
              <div className="row">
                <button type="button" onClick={() => void navigator.clipboard.writeText(f.content)}>
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    download(f.path, f.content);
                  }}
                >
                  Download
                </button>
              </div>
              <pre className="locator-expr small">{f.content}</pre>
            </details>
          ))}

          <h3>Traceability</h3>
          <table>
            <thead>
              <tr>
                <th>Step</th>
                <th>Step definition</th>
                <th>Page method</th>
                <th>Locator</th>
              </tr>
            </thead>
            <tbody>
              {result.traceability.map((t, i) => (
                <tr key={`${t.scenario}-${i}`}>
                  <td>{t.step}</td>
                  <td>
                    {t.stepDefinition.source === 'existing'
                      ? `existing: ${t.stepDefinition.methodName ?? t.stepDefinition.pattern}`
                      : t.stepDefinition.methodName}
                  </td>
                  <td>{t.pageMethod ?? '—'}</td>
                  <td>
                    {t.locator
                      ? `${t.elementRef ?? ''} ${t.locator.strategy}=${t.locator.expression}`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {result.reuse.length > 0 && (
            <>
              <h3>Reused</h3>
              <ul className="small">
                {result.reuse.map((r) => (
                  <li key={`${r.kind}-${r.name}-${r.detail}`}>
                    {r.kind}: {r.name} — {r.detail}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.assumptions.length > 0 && (
            <>
              <h3>Assumptions</h3>
              <ul className="small">
                {result.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </>
          )}
          {result.clarifications.length > 0 && (
            <>
              <h3>Questions</h3>
              <ul className="small">
                {result.clarifications.map((q) => (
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

          {plan && (
            <details>
              <summary className="small">Edit the plan and re-render (no AI call)</summary>
              <textarea
                rows={12}
                spellCheck={false}
                value={planText}
                onChange={(e) => {
                  setPlanText(e.target.value);
                }}
              />
              <div className="row">
                <button type="button" onClick={() => void rerender()}>
                  Render again
                </button>
              </div>
            </details>
          )}
          <p className="muted small">
            Nothing is written to your project; copy or download the files. Writing with a diff
            review arrives in Phase 5.
          </p>
        </div>
      )}
      <StatusLine status={status} />
    </section>
  );
}
