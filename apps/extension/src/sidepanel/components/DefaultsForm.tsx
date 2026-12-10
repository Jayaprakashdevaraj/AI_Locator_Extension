import { useState } from 'react';
import {
  FRAMEWORKS,
  LANGUAGES,
  SettingsResponseSchema,
  type Framework,
  type Language,
  type SettingsResponse,
} from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import { useHasToken } from '../lib/token-store';
import { StatusLine, type Status } from './StatusLine';

export function DefaultsForm(): React.JSX.Element {
  const hasToken = useHasToken();
  const [loaded, setLoaded] = useState<SettingsResponse | null>(null);
  const [language, setLanguage] = useState<Language>('java');
  const [framework, setFramework] = useState<Framework>('selenium');
  const [bdd, setBdd] = useState(true);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const load = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/settings', SettingsResponseSchema);
    if (!res.ok || !res.data) {
      setStatus({
        kind: 'error',
        code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        text: res.ok ? 'Empty response' : res.message,
      });
      return;
    }
    setLoaded(res.data);
    setLanguage(res.data.settings.defaults.language);
    setFramework(res.data.settings.defaults.framework);
    setBdd(res.data.settings.defaults.bdd);
    setStatus({ kind: 'idle' });
  };

  const save = async (): Promise<void> => {
    if (!loaded) return;
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/settings', SettingsResponseSchema, {
      method: 'PUT',
      headers: { 'if-match': `"${loaded.revision}"` },
      body: { ...loaded.settings, defaults: { language, framework, bdd } },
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

  return (
    <section className="card" aria-labelledby="defaults-heading">
      <h2 id="defaults-heading">Defaults</h2>
      {!hasToken ? (
        <p className="muted small">Pair the companion to edit defaults.</p>
      ) : !loaded ? (
        <div className="row">
          <button type="button" onClick={() => void load()}>
            Load settings
          </button>
        </div>
      ) : (
        <>
          <label className="field">
            <span>Language</span>
            <select
              value={language}
              onChange={(e) => {
                setLanguage(e.target.value as Language);
              }}
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Framework</span>
            <select
              value={framework}
              onChange={(e) => {
                setFramework(e.target.value as Framework);
              }}
            >
              {FRAMEWORKS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={bdd}
              onChange={(e) => {
                setBdd(e.target.checked);
              }}
            />
            Cucumber BDD
          </label>
          <p className="muted small">
            Only Java + Selenium generation is planned for the first release.
          </p>
          <div className="row">
            <button type="button" className="primary" onClick={() => void save()}>
              Save
            </button>
            <button type="button" onClick={() => void load()}>
              Reload
            </button>
          </div>
        </>
      )}
      <StatusLine status={status} />
    </section>
  );
}
