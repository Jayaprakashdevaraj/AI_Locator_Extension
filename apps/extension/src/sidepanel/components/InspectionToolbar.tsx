import type { InspectionApi } from '../state/useInspection';
import { StatusLine } from './StatusLine';

export function InspectionToolbar({ api }: { api: InspectionApi }): React.JSX.Element {
  const { tab, tabError, picking } = api;
  const canInspect = tab?.inspectable === true;

  let siteLine: string;
  if (!tab) siteLine = tabError ?? 'Looking for the active tab…';
  else if (!tab.inspectable) siteLine = tab.reason ?? 'This page cannot be inspected.';
  else if (tab.hostPermissionGranted) siteLine = `Site: ${tab.origin ?? ''} (access granted)`;
  else siteLine = `Site: ${tab.origin ?? ''} (access will be requested when you click Inspect)`;

  return (
    <section className="card" aria-labelledby="inspection-heading">
      <h2 id="inspection-heading">Inspection</h2>
      <p className="muted small">{siteLine}</p>
      <div className="row">
        {picking ? (
          <button type="button" className="primary" onClick={() => void api.stop()}>
            Stop inspecting
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={!canInspect}
            onClick={() => void api.start()}
          >
            Inspect
          </button>
        )}
        <button type="button" onClick={() => void api.refreshTab()}>
          Refresh page status
        </button>
        <button type="button" disabled={api.items.length === 0} onClick={api.clearAll}>
          Clear all
        </button>
      </div>
      {picking && (
        <p className="muted small">
          Click = select · Shift+click = add · Alt+drag = area · Esc = stop
        </p>
      )}
      <StatusLine status={api.notice} />
      <p className="muted small" aria-live="polite">
        {api.sync.state === 'ok'
          ? 'Synced with companion inspection session.'
          : api.sync.state === 'error'
            ? `Companion sync failed: ${api.sync.message}`
            : api.sync.message}
      </p>
    </section>
  );
}
