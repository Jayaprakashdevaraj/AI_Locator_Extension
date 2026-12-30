import { useState } from 'react';
import { CodegenPanel } from '../components/CodegenPanel';
import { InspectionToolbar } from '../components/InspectionToolbar';
import { InstructionPanel } from '../components/InstructionPanel';
import { LocatorTester } from '../components/LocatorTester';
import { ManualHtmlPanel } from '../components/ManualHtmlPanel';
import { SelectedElements } from '../components/SelectedElements';
import { StatusLine, type Status } from '../components/StatusLine';
import { checkPageConnection, pingServiceWorker } from '../lib/messaging';
import { useInspection } from '../state/useInspection';

export function CodeGenerator(): React.JSX.Element {
  const api = useInspection();
  const [diag, setDiag] = useState<Status>({ kind: 'idle' });

  const runDiagnostics = async (): Promise<void> => {
    setDiag({ kind: 'busy' });
    const sw = await pingServiceWorker();
    if (!sw.ok) {
      setDiag({ kind: 'error', code: sw.error.code, text: sw.error.message });
      return;
    }
    const page = await checkPageConnection();
    setDiag(
      page.ok
        ? {
            kind: 'success',
            text: `Service worker OK (contract ${sw.data.contractVersion}); page agent connected.`,
          }
        : { kind: 'error', code: page.error.code, text: page.error.message },
    );
  };

  return (
    <div className="page">
      <InspectionToolbar api={api} />
      <SelectedElements api={api} />
      <LocatorTester api={api} />
      <CodegenPanel api={api} />
      <details className="card">
        <summary>Step plan only (no code)</summary>
        <InstructionPanel api={api} />
      </details>
      <ManualHtmlPanel
        onAdd={(elements) => {
          api.addElements(elements);
        }}
      />
      <details className="card">
        <summary>Diagnostics</summary>
        <div className="row">
          <button type="button" onClick={() => void runDiagnostics()}>
            Run connection checks
          </button>
        </div>
        <StatusLine status={diag} />
      </details>
    </div>
  );
}
