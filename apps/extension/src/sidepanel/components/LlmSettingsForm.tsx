import { useState } from 'react';
import {
  COST_PREFERENCES,
  ModelsResponseSchema,
  ProvidersResponseSchema,
  SettingsResponseSchema,
  type CostPreference,
  type LlmProviderId,
  type ModelsResponse,
  type Settings,
  type SettingsResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import { useHasToken } from '../lib/token-store';
import { StatusLine, type Status } from './StatusLine';

type Llm = Settings['llm'];

function numberOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export function LlmSettingsForm(): React.JSX.Element {
  const hasToken = useHasToken();
  const [loaded, setLoaded] = useState<SettingsResponse | null>(null);
  const [llm, setLlm] = useState<Llm | null>(null);
  const [requireConsent, setRequireConsent] = useState(true);
  const [enabled, setEnabled] = useState<LlmProviderId[]>([]);
  const [models, setModels] = useState<Partial<Record<LlmProviderId, ModelsResponse>>>({});
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const loadModels = async (provider: LlmProviderId | null): Promise<void> => {
    if (provider === null || models[provider]) return;
    const res = await apiRequest(`/llm/providers/${provider}/models`, ModelsResponseSchema, {
      timeoutMs: 60_000,
    });
    if (res.ok && res.data) {
      const data = res.data;
      setModels((m) => ({ ...m, [provider]: data }));
    }
  };

  const load = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const [settingsRes, providersRes] = await Promise.all([
      apiRequest('/settings', SettingsResponseSchema),
      apiRequest('/llm/providers', ProvidersResponseSchema),
    ]);
    if (!settingsRes.ok || !settingsRes.data || !providersRes.ok || !providersRes.data) {
      const bad = !settingsRes.ok ? settingsRes : !providersRes.ok ? providersRes : null;
      setStatus({
        kind: 'error',
        code: bad ? bad.code : 'COMPANION_INVALID_RESPONSE',
        text: bad ? bad.message : 'Empty response',
      });
      return;
    }
    setLoaded(settingsRes.data);
    setLlm(structuredClone(settingsRes.data.settings.llm));
    setRequireConsent(settingsRes.data.settings.privacy.requireConsentBeforeAiTransmission);
    setEnabled(providersRes.data.providers.filter((p) => p.enabled).map((p) => p.id));
    setStatus({ kind: 'idle' });
    await Promise.all([
      loadModels(settingsRes.data.settings.llm.primaryProvider),
      loadModels(settingsRes.data.settings.llm.secondaryProvider),
    ]);
  };

  const save = async (): Promise<void> => {
    if (!loaded || !llm) return;
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/settings', SettingsResponseSchema, {
      method: 'PUT',
      headers: { 'if-match': `"${loaded.revision}"` },
      body: {
        ...loaded.settings,
        llm,
        privacy: { ...loaded.settings.privacy, requireConsentBeforeAiTransmission: requireConsent },
      },
    });
    if (!res.ok || !res.data) {
      setStatus({
        kind: 'error',
        code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        text:
          !res.ok && res.status === 412
            ? 'Settings changed elsewhere. Reload and try again.'
            : res.ok
              ? 'Empty response'
              : res.message,
      });
      return;
    }
    setLoaded(res.data);
    setStatus({ kind: 'success', text: `Saved (revision ${res.data.revision}).` });
  };

  const update = (patch: Partial<Llm>): void => {
    setLlm((current) => (current ? { ...current, ...patch } : current));
  };

  const providerSelect = (
    label: string,
    value: LlmProviderId | null,
    onChange: (p: LlmProviderId | null) => void,
    exclude?: LlmProviderId | null,
  ): React.JSX.Element => (
    <label className="field">
      <span>{label}</span>
      <select
        value={value ?? ''}
        onChange={(e) => {
          const next = e.target.value === '' ? null : (e.target.value as LlmProviderId);
          onChange(next);
          void loadModels(next);
        }}
      >
        <option value="">— none —</option>
        {enabled
          .filter((p) => p !== exclude)
          .map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
      </select>
    </label>
  );

  const modelSelect = (provider: LlmProviderId | null): React.JSX.Element | null => {
    if (!provider || !llm) return null;
    const list = models[provider];
    return (
      <label className="field">
        <span>{provider} model</span>
        <select
          value={llm.models[provider] ?? ''}
          onChange={(e) => {
            update({
              models: { ...llm.models, [provider]: e.target.value === '' ? null : e.target.value },
            });
          }}
        >
          <option value="">Default for “{llm.costPreference}”</option>
          {(list?.models ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName} — ${m.pricing.inputUsdPerMTok}/${m.pricing.outputUsdPerMTok} per 1M
              {m.available === false ? ' (not offered to this key)' : ''}
            </option>
          ))}
        </select>
      </label>
    );
  };

  const budgetField = (
    label: string,
    key: keyof Llm['budget'],
    step: string,
  ): React.JSX.Element | null =>
    llm ? (
      <label className="field">
        <span>{label}</span>
        <input
          type="text"
          inputMode="decimal"
          placeholder="no limit"
          value={llm.budget[key] ?? ''}
          step={step}
          onChange={(e) => {
            const n = numberOrNull(e.target.value);
            update({
              budget: {
                ...llm.budget,
                [key]: key === 'warnAtPercent' ? (n ?? llm.budget.warnAtPercent) : n,
              },
            });
          }}
        />
      </label>
    ) : null;

  return (
    <section className="card" aria-labelledby="routing-heading">
      <h2 id="routing-heading">AI routing, privacy &amp; budget</h2>
      {!hasToken ? (
        <p className="muted small">Pair the companion to edit AI settings.</p>
      ) : !llm ? (
        <div className="row">
          <button type="button" onClick={() => void load()}>
            Load AI settings
          </button>
        </div>
      ) : (
        <>
          {providerSelect('Primary provider', llm.primaryProvider, (p) => {
            update({ primaryProvider: p, ...(p === null ? { secondaryProvider: null } : {}) });
          })}
          {modelSelect(llm.primaryProvider)}
          {providerSelect(
            'Secondary provider (fallback)',
            llm.secondaryProvider,
            (p) => {
              update({ secondaryProvider: p });
            },
            llm.primaryProvider,
          )}
          {modelSelect(llm.secondaryProvider)}
          <label className="field">
            <span>Cost vs. quality</span>
            <select
              value={llm.costPreference}
              onChange={(e) => {
                update({ costPreference: e.target.value as CostPreference });
              }}
            >
              {COST_PREFERENCES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={llm.allowFallback}
              onChange={(e) => {
                update({ allowFallback: e.target.checked });
              }}
            />
            Allow fallback to the secondary provider (each request must still opt in)
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={llm.claudeRefusalFallback}
              onChange={(e) => {
                update({ claudeRefusalFallback: e.target.checked });
              }}
            />
            Claude: retry a declined request on another Claude model (stays with Anthropic)
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={requireConsent}
              onChange={(e) => {
                setRequireConsent(e.target.checked);
              }}
            />
            Ask before any page data is sent to an AI provider
          </label>
          {budgetField('Daily budget (USD)', 'dailyUsd', '0.01')}
          {budgetField('Monthly budget (USD)', 'monthlyUsd', '0.01')}
          {budgetField('Max requests per day', 'maxRequestsPerDay', '1')}
          {budgetField('Warn at % of a limit', 'warnAtPercent', '1')}
          <div className="row">
            <button type="button" className="primary" onClick={() => void save()}>
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setModels({});
                void load();
              }}
            >
              Reload
            </button>
          </div>
        </>
      )}
      <StatusLine status={status} />
    </section>
  );
}
