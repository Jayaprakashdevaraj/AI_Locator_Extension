import { useState } from 'react';
import { SystemInfoResponseSchema } from '@ai-locator/shared';
import { apiRequest, checkCompanionHealth } from '../lib/companion-client';
import { clearToken, isValidToken, saveToken, useHasToken } from '../lib/token-store';
import { StatusLine, type Status } from './StatusLine';

export function CompanionPairing(): React.JSX.Element {
  const hasToken = useHasToken();
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const onPair = async (): Promise<void> => {
    const token = draft.trim();
    if (!isValidToken(token)) {
      setStatus({
        kind: 'error',
        code: 'VALIDATION_INVALID_TOKEN',
        text: 'Token must be the 43-character value printed by `npm run companion:token`.',
      });
      return;
    }
    setStatus({ kind: 'busy' });
    const res = await apiRequest('/system/handshake', SystemInfoResponseSchema, {
      method: 'POST',
      token,
    });
    if (!res.ok || !res.data) {
      setStatus({
        kind: 'error',
        code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        text: res.ok ? 'Empty response' : res.message,
      });
      return;
    }
    await saveToken(token);
    setDraft('');
    setStatus({
      kind: 'success',
      text: `Paired with ${res.data.name} ${res.data.version} (contract ${res.data.contractVersion}).`,
    });
  };

  const onCheck = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const health = await checkCompanionHealth();
    if (health.state === 'offline') {
      setStatus({ kind: 'error', code: 'COMPANION_OFFLINE', text: health.reason });
      return;
    }
    if (!hasToken) {
      setStatus({ kind: 'success', text: 'Companion is running. Paste the token to pair.' });
      return;
    }
    const res = await apiRequest('/system/handshake', SystemInfoResponseSchema, { method: 'POST' });
    setStatus(
      res.ok && res.data
        ? { kind: 'success', text: `Connected and paired (contract ${res.data.contractVersion}).` }
        : {
            kind: 'error',
            code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
            text: res.ok ? 'Empty response' : res.message,
          },
    );
  };

  return (
    <section className="card" aria-labelledby="pairing-heading">
      <h2 id="pairing-heading">Local companion</h2>
      <p className="muted small">
        Runs on this computer only. The token is kept in browser memory for this session and is
        never sent anywhere except 127.0.0.1.
      </p>
      <p className="small">
        Status: <strong>{hasToken ? 'paired' : 'not paired'}</strong>
      </p>
      {!hasToken && (
        <label className="field">
          <span>Companion token</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            maxLength={64}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
          />
        </label>
      )}
      <div className="row">
        {!hasToken && (
          <button
            type="button"
            className="primary"
            disabled={draft.trim().length === 0}
            onClick={() => void onPair()}
          >
            Pair
          </button>
        )}
        <button type="button" onClick={() => void onCheck()}>
          Check connection
        </button>
        {hasToken && (
          <button
            type="button"
            onClick={() => {
              void clearToken().then(() => {
                setStatus({ kind: 'success', text: 'Token removed from this browser.' });
              });
            }}
          >
            Forget token
          </button>
        )}
      </div>
      <StatusLine status={status} />
    </section>
  );
}
