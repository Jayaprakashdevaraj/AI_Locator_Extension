import { useState } from 'react';
import {
  ConnectionTestResponseSchema,
  KeyStatusResponseSchema,
  ProvidersResponseSchema,
  type LlmProviderId,
  type ProvidersResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import { useHasToken } from '../lib/token-store';
import { StatusLine, type Status } from './StatusLine';

/**
 * API keys are sent once to the companion, which stores them in the OS credential store.
 * The extension never stores, logs or re-displays a key: the input is cleared after saving.
 */
export function ProviderKeys(): React.JSX.Element {
  const hasToken = useHasToken();
  const [data, setData] = useState<ProvidersResponse | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<LlmProviderId, string>>>({});
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const fail = (code: string, text: string): void => {
    setStatus({ kind: 'error', code, text });
  };

  const load = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/llm/providers', ProvidersResponseSchema);
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setData(res.data);
    setStatus({ kind: 'idle' });
  };

  const saveKey = async (provider: LlmProviderId): Promise<void> => {
    const apiKey = drafts[provider]?.trim() ?? '';
    setDrafts((d) => ({ ...d, [provider]: '' })); // drop the key from memory immediately
    if (apiKey.length === 0) return;
    setStatus({ kind: 'busy' });
    const res = await apiRequest(`/llm/providers/${provider}/key`, KeyStatusResponseSchema, {
      method: 'PUT',
      body: { apiKey },
    });
    if (!res.ok) {
      fail(res.code, res.message);
      return;
    }
    await load();
    setStatus({ kind: 'success', text: `${provider} key saved in the OS credential store.` });
  };

  const removeKey = async (provider: LlmProviderId): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest(`/llm/providers/${provider}/key`, null, { method: 'DELETE' });
    if (!res.ok) {
      fail(res.code, res.message);
      return;
    }
    await load();
    setStatus({ kind: 'success', text: `${provider} key removed.` });
  };

  const test = async (provider: LlmProviderId): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest(`/llm/providers/${provider}/test`, ConnectionTestResponseSchema, {
      method: 'POST',
      timeoutMs: 120_000,
    });
    await load();
    if (!res.ok || !res.data) {
      fail(
        res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        res.ok ? 'Empty response' : res.message,
      );
      return;
    }
    setStatus({
      kind: 'success',
      text: `${provider}: connected in ${res.data.latencyMs} ms (${res.data.liveModelCount} models visible).`,
    });
  };

  return (
    <section className="card" aria-labelledby="keys-heading">
      <h2 id="keys-heading">LLM providers &amp; API keys</h2>
      {!hasToken ? (
        <p className="muted small">Pair the companion to manage providers.</p>
      ) : !data ? (
        <div className="row">
          <button type="button" onClick={() => void load()}>
            Load providers
          </button>
        </div>
      ) : (
        <>
          <p className="muted small">
            Keys are stored by the companion in <strong>{data.keyStore.kind}</strong>; they are
            never shown again or kept in the extension.
          </p>
          <ul className="element-list">
            {data.providers
              .filter((p) => p.enabled)
              .map((p) => (
                <li key={p.id} className="element-card">
                  <div className="element-head">
                    <span className="element-title">{p.displayName}</span>
                    <span className="badges">
                      {p.id !== 'mock' && (
                        <span className={`badge ${p.keyConfigured ? 'badge-ok' : 'badge-warn'}`}>
                          {p.keyConfigured ? 'key set' : 'no key'}
                        </span>
                      )}
                      <span
                        className={`badge ${p.health.status === 'ok' ? 'badge-ok' : p.health.status === 'error' ? 'badge-err' : ''}`}
                      >
                        {p.health.status === 'error'
                          ? (p.health.errorCode ?? 'error')
                          : p.health.status}
                      </span>
                    </span>
                  </div>
                  <p className="muted small">
                    Sends to: <code>{p.endpointHost ?? 'nowhere (offline)'}</code>
                  </p>
                  {p.id !== 'mock' && (
                    <div className="row">
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={p.keyConfigured ? 'Replace key…' : 'Paste API key…'}
                        aria-label={`${p.displayName} API key`}
                        value={drafts[p.id] ?? ''}
                        onChange={(e) => {
                          setDrafts((d) => ({ ...d, [p.id]: e.target.value }));
                        }}
                      />
                      <button type="button" className="primary" onClick={() => void saveKey(p.id)}>
                        Save
                      </button>
                      {p.keyConfigured && (
                        <button type="button" onClick={() => void removeKey(p.id)}>
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                  <div className="row">
                    <button
                      type="button"
                      disabled={!p.keyConfigured}
                      onClick={() => void test(p.id)}
                    >
                      Test connection
                    </button>
                  </div>
                </li>
              ))}
          </ul>
          <div className="row">
            <button type="button" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        </>
      )}
      <StatusLine status={status} />
    </section>
  );
}
