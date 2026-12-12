import { useCallback, useEffect, useState } from 'react';
import {
  LIBRARY_LIMITS,
  LOCATOR_LIMITS,
  LOCATOR_STRATEGIES,
  LibraryEntrySchema,
  LibraryExportSchema,
  LibraryImportResponseSchema,
  LibraryListResponseSchema,
  type LibraryEntryInput,
  type LibrarySummary,
  type LocatorStrategy,
} from '@ai-locator/shared';
import { StatusLine, type Status } from '../components/StatusLine';
import { apiRequest } from '../lib/companion-client';
import { LIBRARY_CHANGED_EVENT } from '../lib/library';
import { useHasToken } from '../lib/token-store';

function inputOf(entry: LibrarySummary): LibraryEntryInput {
  const input: LibraryEntryInput &
    Partial<Pick<LibrarySummary, 'id' | 'revision' | 'createdAt' | 'updatedAt'>> = { ...entry };
  delete input.id;
  delete input.revision;
  delete input.createdAt;
  delete input.updatedAt;
  return input;
}

function EditForm({
  entry,
  onDone,
}: {
  entry: LibrarySummary;
  onDone: (changed: boolean) => void;
}): React.JSX.Element {
  const [name, setName] = useState(entry.name);
  const [group, setGroup] = useState(entry.group);
  const [description, setDescription] = useState(entry.description ?? '');
  const [strategy, setStrategy] = useState<LocatorStrategy>(entry.strategy);
  const [expression, setExpression] = useState(entry.expression);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const locatorChanged = strategy !== entry.strategy || expression.trim() !== entry.expression;

  const onSave = async (): Promise<void> => {
    setStatus({ kind: 'busy' });
    const desc = description.trim();
    const rest = inputOf(entry);
    delete rest.description;
    const body: LibraryEntryInput = {
      ...rest,
      name: name.trim(),
      group: group.trim(),
      ...(desc ? { description: desc } : {}),
      strategy,
      expression: expression.trim(),
    };
    const res = await apiRequest(`/library/locators/${entry.id}`, LibraryEntrySchema, {
      method: 'PUT',
      body,
      headers: { 'if-match': `"${entry.revision}"` },
    });
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code, text: res.message });
      return;
    }
    onDone(true);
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
        <span>Group</span>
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
        <span>Description</span>
        <input
          type="text"
          value={description}
          maxLength={LIBRARY_LIMITS.maxDescriptionChars}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
      </label>
      <label className="field">
        <span>Strategy</span>
        <select
          value={strategy}
          onChange={(e) => {
            setStrategy(e.target.value as LocatorStrategy);
          }}
        >
          {LOCATOR_STRATEGIES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Locator</span>
        <input
          type="text"
          value={expression}
          spellCheck={false}
          maxLength={LOCATOR_LIMITS.maxExpressionChars}
          onChange={(e) => {
            setExpression(e.target.value);
          }}
        />
      </label>
      {locatorChanged && (
        <p className="muted small">
          Changing the locator clears its validation: re-validate it on the page.
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!name.trim() || !group.trim() || !expression.trim()}
          onClick={() => void onSave()}
        >
          Save changes
        </button>
        <button
          type="button"
          onClick={() => {
            onDone(false);
          }}
        >
          Cancel
        </button>
      </div>
      <StatusLine status={status} />
    </div>
  );
}

function EntryRow({
  entry,
  onChanged,
}: {
  entry: LibrarySummary;
  onChanged: () => void;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const validation = entry.validation;

  const onDelete = async (): Promise<void> => {
    const res = await apiRequest(`/library/locators/${entry.id}`, null, {
      method: 'DELETE',
      headers: { 'if-match': `"${entry.revision}"` },
    });
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code, text: res.message });
      return;
    }
    onChanged();
  };

  return (
    <li className="element-card">
      <div className="element-head">
        <strong>{entry.name}</strong>
        <span className="badges">
          <span className="badge">{entry.group}</span>
          <span className="badge">{entry.strategy}</span>
          {entry.score !== undefined && <span className="badge">score {entry.score}</span>}
        </span>
      </div>
      <code className="locator-expr">{entry.expression}</code>
      {entry.description && <p className="small">{entry.description}</p>}
      <p className="muted small">
        {validation
          ? `${validation.state} · ${validation.matchCount ?? '?'} match(es) · ${validation.context === 'live-page' ? (validation.pageOrigin ?? 'live page') : 'pasted HTML'} · ${new Date(validation.checkedAt).toLocaleString()}`
          : 'Not validated'}
        {entry.stability
          ? ` · stability ${entry.stability.estimate} (est., ${entry.stability.snapshots} snapshot(s))`
          : ''}
        {` · rev ${entry.revision}`}
      </p>
      <div className="row">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(entry.expression).catch(() => undefined);
          }}
        >
          Copy
        </button>
        <button
          type="button"
          aria-expanded={editing}
          onClick={() => {
            setEditing(!editing);
          }}
        >
          Edit
        </button>
        {confirmDelete ? (
          <>
            <button type="button" className="danger" onClick={() => void onDelete()}>
              Confirm delete
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            Delete
          </button>
        )}
      </div>
      <StatusLine status={status} />
      {editing && (
        <EditForm
          entry={entry}
          onDone={(changed) => {
            setEditing(false);
            if (changed) onChanged();
          }}
        />
      )}
    </li>
  );
}

/** Locator library (architecture §7.12): saved locators, stored by the local companion. */
export function Library(): React.JSX.Element {
  const hasToken = useHasToken();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [strategy, setStrategy] = useState<LocatorStrategy | ''>('');
  const [items, setItems] = useState<LibrarySummary[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const load = useCallback(
    async (cursor?: string): Promise<void> => {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (group) params.set('group', group);
      if (strategy) params.set('strategy', strategy);
      if (cursor) params.set('cursor', cursor);
      const qs = params.toString();
      const res = await apiRequest(
        `/library/locators${qs ? `?${qs}` : ''}`,
        LibraryListResponseSchema,
      );
      if (!res.ok || !res.data) {
        setStatus(res.ok ? { kind: 'idle' } : { kind: 'error', code: res.code, text: res.message });
        return;
      }
      const data = res.data;
      setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
      setGroups(data.groups);
      setTotal(data.total);
      setNextCursor(data.nextCursor);
      setStatus({ kind: 'idle' });
    },
    [q, group, strategy],
  );

  useEffect(() => {
    if (!hasToken) return;
    const handle = window.setTimeout(() => void load(), 250); // debounce typing
    return () => {
      window.clearTimeout(handle);
    };
  }, [hasToken, load]);

  useEffect(() => {
    const onChange = (): void => {
      void load();
    };
    window.addEventListener(LIBRARY_CHANGED_EVENT, onChange);
    return () => {
      window.removeEventListener(LIBRARY_CHANGED_EVENT, onChange);
    };
  }, [load]);

  const onExport = async (): Promise<void> => {
    const res = await apiRequest('/library/export', LibraryExportSchema);
    if (!res.ok || !res.data) {
      setStatus(
        res.ok
          ? { kind: 'error', code: 'COMPANION_INVALID_RESPONSE', text: 'Empty response' }
          : { kind: 'error', code: res.code, text: res.message },
      );
      return;
    }
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `locator-library-${res.data.exportedAt.slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
    setStatus({ kind: 'success', text: `Exported ${res.data.entries.length} entries.` });
  };

  const onImport = async (file: File): Promise<void> => {
    if (file.size > LIBRARY_LIMITS.importBodyBytes) {
      setStatus({
        kind: 'error',
        code: 'VALIDATION_PAYLOAD_TOO_LARGE',
        text: 'File is larger than 8 MB.',
      });
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(await file.text()) as unknown;
    } catch {
      setStatus({
        kind: 'error',
        code: 'VALIDATION_INVALID_REQUEST',
        text: 'File is not valid JSON.',
      });
      return;
    }
    setStatus({ kind: 'busy' });
    // The companion validates every field; nothing is trusted here.
    const res = await apiRequest('/library/import', LibraryImportResponseSchema, {
      method: 'POST',
      body: data,
    });
    if (!res.ok || !res.data) {
      setStatus(
        res.ok
          ? { kind: 'error', code: 'COMPANION_INVALID_RESPONSE', text: 'Empty response' }
          : { kind: 'error', code: res.code, text: res.message },
      );
      return;
    }
    setStatus({
      kind: 'success',
      text: `Imported ${res.data.imported}, skipped ${res.data.duplicatesSkipped} duplicate(s). Library now has ${res.data.total}.`,
    });
    void load();
  };

  if (!hasToken) {
    return (
      <div className="page">
        <section className="card">
          <h2>Locator library</h2>
          <p className="muted">Pair the companion in Settings to use the library.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <section className="card" aria-labelledby="library-heading">
        <h2 id="library-heading">Locator library ({total})</h2>
        <label className="field">
          <span>Search</span>
          <input
            type="search"
            value={q}
            maxLength={LIBRARY_LIMITS.maxQueryChars}
            onChange={(e) => {
              setQ(e.target.value);
            }}
          />
        </label>
        <div className="row">
          <label className="field">
            <span>Group</span>
            <select
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
              }}
            >
              <option value="">All groups</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Strategy</span>
            <select
              value={strategy}
              onChange={(e) => {
                setStrategy(e.target.value as LocatorStrategy | '');
              }}
            >
              <option value="">All</option>
              {LOCATOR_STRATEGIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <button type="button" onClick={() => void onExport()}>
            Export JSON
          </button>
          <label className="file-button">
            Import JSON
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void onImport(file);
              }}
            />
          </label>
        </div>
        <StatusLine status={status} />
      </section>
      {items.length === 0 ? (
        <p className="muted">No saved locators yet. Save one from a selected element.</p>
      ) : (
        <ul className="element-list">
          {items.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onChanged={() => void load()} />
          ))}
        </ul>
      )}
      {nextCursor && (
        <button type="button" onClick={() => void load(nextCursor)}>
          Load more
        </button>
      )}
    </div>
  );
}
