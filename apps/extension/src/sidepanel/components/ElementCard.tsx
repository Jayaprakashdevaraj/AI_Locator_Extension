import { useState } from 'react';
import type { DomNodeSummary } from '@ai-locator/shared';
import type { SelectedItem } from '../state/useInspection';
import { LocatorList } from './LocatorList';

function shortLabel(tagName: string, attributes: Record<string, string>): string {
  let label = tagName;
  if (attributes.id) label += `#${attributes.id}`;
  const firstClass = attributes.class?.trim().split(/\s+/)[0];
  if (firstClass) label += `.${firstClass}`;
  return label;
}

function summaryLabel(node: DomNodeSummary): string {
  return shortLabel(node.tagName, node.attributes);
}

/** Renders one captured element. All values are rendered as React text (never as HTML). */
export function ElementCard({
  item,
  onRemove,
  onRevalidate,
}: {
  item: SelectedItem;
  onRemove: () => void;
  onRevalidate?: () => void;
}): React.JSX.Element {
  const { element } = item;
  const synced = item.elementId !== undefined;
  const [open, setOpen] = useState(false);
  const detailsId = `details-${element.captureId}`;

  return (
    <li className="element-card">
      <div className="element-head">
        <code className="element-title">{shortLabel(element.tagName, element.attributes)}</code>
        <span className="badges">
          {element.role && <span className="badge">{element.role}</span>}
          <span className="badge">{element.source === 'live-page' ? 'live' : 'pasted'}</span>
          {synced && <span className="badge badge-ok">synced</span>}
        </span>
      </div>
      {element.accessibleName && (
        <p className="small">
          <span className="muted">Name:</span> {element.accessibleName}
        </p>
      )}
      {element.visibleText && element.visibleText !== element.accessibleName && (
        <p className="small">
          <span className="muted">Text:</span> {element.visibleText}
        </p>
      )}
      {element.warnings.length > 0 && (
        <ul className="warnings small">
          {element.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <LocatorList item={item} {...(onRevalidate ? { onRevalidate } : {})} />
      <div className="row">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Hide details' : 'Details'}
        </button>
        <button type="button" onClick={onRemove} aria-label={`Remove ${element.tagName}`}>
          Remove
        </button>
        {element.redactions.length > 0 && (
          <span className="muted small">{element.redactions.length} value(s) redacted</span>
        )}
      </div>
      {open && (
        <div id={detailsId} className="details small">
          <h3>Attributes</h3>
          <table>
            <tbody>
              {Object.entries(element.attributes).map(([name, value]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {element.parentPath.length > 0 && (
            <>
              <h3>Parent path</h3>
              <p>
                <code>{[...element.parentPath].reverse().map(summaryLabel).join(' > ')}</code>
              </p>
            </>
          )}
          {element.shadowPath.length > 0 && (
            <>
              <h3>Shadow path (innermost first)</h3>
              <p>
                <code>
                  {element.shadowPath
                    .map((s) => `${s.hostTagName}${s.hostId ? `#${s.hostId}` : ''} [${s.mode}]`)
                    .join(' < ')}
                </code>
              </p>
            </>
          )}
          {element.frameBoundary && (
            <>
              <h3>Frame boundary</h3>
              <p>
                {element.frameBoundary.status}{' '}
                {element.frameBoundary.srcOrigin ? `(${element.frameBoundary.srcOrigin})` : ''}:{' '}
                {element.frameBoundary.reason}
              </p>
            </>
          )}
          {element.boundingBox && (
            <p className="muted">
              Box: x {element.boundingBox.x}, y {element.boundingBox.y}, {element.boundingBox.width}
              ×{element.boundingBox.height}
            </p>
          )}
          {element.redactions.length > 0 && (
            <>
              <h3>Redactions</h3>
              <ul>
                {element.redactions.map((r) => (
                  <li key={`${r.target}|${r.reason}`}>
                    <code>{r.target}</code>: {r.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="muted">Captured {new Date(element.capturedAt).toLocaleTimeString()}</p>
        </div>
      )}
    </li>
  );
}
