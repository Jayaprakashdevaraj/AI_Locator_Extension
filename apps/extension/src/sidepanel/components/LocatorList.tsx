import { useState } from 'react';
import { LIBRARY_LIMITS, type LocatorCandidate } from '@ai-locator/shared';
import {
  defaultEntryName,
  defaultGroup,
  notifyLibraryChanged,
  saveToLibrary,
  toLibraryInput,
} from '../lib/library';
import type { SelectedItem } from '../state/useInspection';
import { StatusLine, type Status } from './StatusLine';

const INITIAL_VISIBLE = 5;

const STRATEGY_LABEL: Record<LocatorCandidate['strategy'], string> = {
  id: 'id',
  name: 'name',
  className: 'className',
  css: 'CSS',
  xpath: 'XPath',
  linkText: 'linkText',
  partialLinkText: 'partialLinkText',
};

function uniquenessBadge(c: LocatorCandidate): { text: string; className: string } {
  switch (c.uniqueness) {
    case 'unique':
      return { text: '1 match', className: 'badge badge-ok' };
    case 'multiple':
      return {
        text: `${c.matchCount ?? '?'}${c.countCapped ? '+' : ''} matches`,
        className: 'badge badge-warn',
      };
    case 'no-match':
      return { text: '0 matches', className: 'badge badge-err' };
    case 'unknown':
      return { text: 'not measured', className: 'badge' };
  }
}

function validationText(c: LocatorCandidate, stale: boolean): string {
  if (stale) return 'stale';
  switch (c.validation) {
    case 'intended-element-verified':
      return 'verified';
    case 'dom-validated':
      return 'DOM-validated';
    default:
      return c.validation;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function SaveForm({
  item,
  candidate,
  onDone,
}: {
  item: SelectedItem;
  candidate: LocatorCandidate;
  onDone: () => void;
}): React.JSX.Element {
  const [name, setName] = useState(() => defaultEntryName(item));
  const [group, setGroup] = useState(() => defaultGroup(item));
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const onSave = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await saveToLibrary(toLibraryInput(item, candidate, { name, group, description }));
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code, text: res.message });
      return;
    }
    notifyLibraryChanged();
    setStatus({ kind: 'success', text: 'Saved to the locator library.' });
    window.setTimeout(onDone, 1200);
  };

  return (
    <div className="save-form">
      <label className="field">
        <span>Name</span>
        <input
          type="text"
          value={name}
          maxLength={LIBRARY_LIMITS.maxNameChars}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      <label className="field">
        <span>Group (page or component)</span>
        <input
          type="text"
          value={group}
          maxLength={LIBRARY_LIMITS.maxGroupChars}
          onChange={(e) => {
            setGroup(e.target.value);
          }}
        />
      </label>
      <label className="field">
        <span>Description (optional)</span>
        <input
          type="text"
          value={description}
          maxLength={LIBRARY_LIMITS.maxDescriptionChars}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!name.trim() || !group.trim() || status.kind === 'busy'}
          onClick={() => void onSave()}
        >
          Save
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
      <StatusLine status={status} />
    </div>
  );
}

function LocatorRow({
  item,
  candidate,
}: {
  item: SelectedItem;
  candidate: LocatorCandidate;
}): React.JSX.Element {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [saving, setSaving] = useState(false);
  const unique = uniquenessBadge(candidate);
  const stale = item.stale === true;

  return (
    <li className={`locator-row${candidate.uniqueness !== 'unique' ? ' locator-weak' : ''}`}>
      <div className="locator-head">
        <span className="locator-score" title="Score out of 100 (see Why?)">
          {candidate.score}
        </span>
        <span className="badge">{STRATEGY_LABEL[candidate.strategy]}</span>
        <code className="locator-expr">{candidate.expression}</code>
      </div>
      <div className="badges">
        <span className={unique.className}>{unique.text}</span>
        <span
          className={
            candidate.validation === 'intended-element-verified' && !stale
              ? 'badge badge-ok'
              : candidate.validation === 'failed'
                ? 'badge badge-err'
                : 'badge'
          }
        >
          {validationText(candidate, stale)}
        </span>
        <span className="badge" title="Estimate from the available DOM snapshots">
          stability: {candidate.stability} (est.)
        </span>
        {candidate.dynamicAttributeRisk !== 'low' && (
          <span
            className={
              candidate.dynamicAttributeRisk === 'high' ? 'badge badge-err' : 'badge badge-warn'
            }
          >
            dynamic risk: {candidate.dynamicAttributeRisk}
          </span>
        )}
      </div>
      {candidate.warnings.length > 0 && (
        <ul className="warnings small">
          {candidate.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="row">
        <button
          type="button"
          onClick={() => {
            void copyText(candidate.expression).then((ok) => {
              setCopied(ok ? 'ok' : 'failed');
              window.setTimeout(() => {
                setCopied('idle');
              }, 1500);
            });
          }}
        >
          {copied === 'ok' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy'}
        </button>
        <button
          type="button"
          aria-expanded={saving}
          onClick={() => {
            setSaving(!saving);
          }}
        >
          Save to library
        </button>
        <details className="why">
          <summary>Why?</summary>
          <ul className="small">
            {candidate.rationale.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      </div>
      {saving && (
        <SaveForm
          item={item}
          candidate={candidate}
          onDone={() => {
            setSaving(false);
          }}
        />
      )}
    </li>
  );
}

/** Ranked locator candidates for one selected element. */
export function LocatorList({
  item,
  onRevalidate,
}: {
  item: SelectedItem;
  onRevalidate?: () => void;
}): React.JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const set = item.locators;
  if (!set) {
    return <p className="muted small">No locators available for this element.</p>;
  }
  const visible = showAll ? set.candidates : set.candidates.slice(0, INITIAL_VISIBLE);
  const evidence = set.attributeEvidence ?? [];
  const changed = evidence.filter((e) => e.observation !== 'unchanged');

  return (
    <div className="locators">
      <div className="locators-head">
        <h3>Locators ({set.candidates.length})</h3>
        {onRevalidate && (
          <button type="button" onClick={onRevalidate}>
            Re-validate on page
          </button>
        )}
      </div>
      {item.stale && (
        <p className="status status-error small" role="alert">
          The page navigated or reloaded since these locators were measured. Re-validate before
          relying on them.
        </p>
      )}
      {item.revalidation?.stale && item.revalidation.foundBy && (
        <p className="small">
          Re-found after a page change with <code>{item.revalidation.foundBy.expression}</code>{' '}
          {item.revalidation.fingerprintMatch
            ? '(attributes match: likely the same element)'
            : '(attributes differ: check it is the right element)'}
          .
        </p>
      )}
      {set.snapshots > 1 && evidence.length > 0 && (
        <p className="small">
          <span className="muted">Evidence from {set.snapshots} snapshots:</span>{' '}
          {changed.length === 0
            ? 'no attribute changed (still not proof of stability).'
            : `changed: ${changed.map((e) => `${e.attribute} (${e.observation})`).join(', ')}.`}
        </p>
      )}
      {set.shadowHostChain.length > 0 && (
        <p className="small">
          <span className="muted">Shadow host chain (outermost first):</span>{' '}
          <code>
            {set.shadowHostChain
              .map((h) => h.selector ?? `${h.hostTagName} (no unique selector)`)
              .join(' → ')}
          </code>
        </p>
      )}
      {set.dynamicFindings.length > 0 && (
        <ul className="warnings small">
          {set.dynamicFindings.map((f, i) => (
            <li key={`${f.target}-${String(i)}`}>
              <code>{f.target}</code> looks generated ({f.risk} risk): {f.reason}
            </li>
          ))}
        </ul>
      )}
      <ol className="locator-list">
        {visible.map((c) => (
          <LocatorRow key={`${c.strategy}|${c.expression}`} item={item} candidate={c} />
        ))}
      </ol>
      {set.candidates.length > INITIAL_VISIBLE && (
        <button
          type="button"
          onClick={() => {
            setShowAll(!showAll);
          }}
        >
          {showAll ? 'Show fewer' : `Show all ${set.candidates.length}`}
        </button>
      )}
      <ul className="muted small notes">
        {set.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}
