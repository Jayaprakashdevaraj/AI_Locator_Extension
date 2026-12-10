import { useState } from 'react';
import { StatusLine, type Status } from '../components/StatusLine';
import { checkPageConnection, pingServiceWorker } from '../lib/messaging';

export function CodeGenerator(): React.JSX.Element {
  const [swStatus, setSwStatus] = useState<Status>({ kind: 'idle' });
  const [pageStatus, setPageStatus] = useState<Status>({ kind: 'idle' });

  const onPingServiceWorker = async (): Promise<void> => {
    setSwStatus({ kind: 'busy' });
    const result = await pingServiceWorker();
    setSwStatus(
      result.ok
        ? { kind: 'success', text: `Service worker OK (contract ${result.data.contractVersion})` }
        : { kind: 'error', code: result.error.code, text: result.error.message },
    );
  };

  const onCheckPage = async (): Promise<void> => {
    setPageStatus({ kind: 'busy' });
    const result = await checkPageConnection();
    setPageStatus(
      result.ok
        ? {
            kind: 'success',
            text: `Page agent connected (document ${result.data.documentReadyState}, top frame: ${String(result.data.isTopFrame)})`,
          }
        : { kind: 'error', code: result.error.code, text: result.error.message },
    );
  };

  return (
    <div className="page">
      <section className="card">
        <h2>Inspection</h2>
        <p className="muted">
          Element picker, locator candidates and code generation arrive in Phases 1–4.
        </p>
      </section>

      <section className="card">
        <h2>Diagnostics</h2>
        <div className="row">
          <button type="button" onClick={() => void onPingServiceWorker()}>
            Ping service worker
          </button>
        </div>
        <StatusLine status={swStatus} />
        <div className="row">
          <button type="button" onClick={() => void onCheckPage()}>
            Test page connection
          </button>
        </div>
        <StatusLine status={pageStatus} />
      </section>
    </div>
  );
}
