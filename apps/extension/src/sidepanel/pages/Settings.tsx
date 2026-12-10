import { useState } from 'react';
import { StatusLine, type Status } from '../components/StatusLine';
import { checkCompanionHealth } from '../lib/companion-client';

export function Settings(): React.JSX.Element {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const onCheck = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const result = await checkCompanionHealth();
    setStatus(
      result.state === 'online'
        ? { kind: 'success', text: 'Companion is running on 127.0.0.1:47615' }
        : { kind: 'error', code: 'COMPANION_OFFLINE', text: result.reason },
    );
  };

  return (
    <div className="page">
      <section className="card">
        <h2>Local companion</h2>
        <p className="muted">
          Runs on this computer only. Provider keys and project processing stay local.
        </p>
        <div className="row">
          <button type="button" onClick={() => void onCheck()}>
            Check connection
          </button>
        </div>
        <StatusLine status={status} />
      </section>

      <section className="card">
        <h2>LLM provider</h2>
        <p className="muted">Provider, model and API-key setup arrive in Phase 3.</p>
      </section>

      <section className="card">
        <h2>Defaults</h2>
        <p className="muted">Language / framework defaults are editable from Phase 1.</p>
      </section>
    </div>
  );
}
