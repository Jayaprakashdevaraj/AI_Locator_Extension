export type Status =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'success'; text: string }
  | { kind: 'error'; code: string; text: string };

/** Renders status text as plain React text nodes (never HTML) to avoid injection. */
export function StatusLine({ status }: { status: Status }): React.JSX.Element | null {
  switch (status.kind) {
    case 'idle':
      return null;
    case 'busy':
      return <p className="status status-busy">Checking…</p>;
    case 'success':
      return (
        <p className="status status-ok" role="status">
          {status.text}
        </p>
      );
    case 'error':
      return (
        <p className="status status-error" role="alert">
          <code>{status.code}</code> {status.text}
        </p>
      );
  }
}
