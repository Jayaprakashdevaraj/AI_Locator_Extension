import { randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import {
  LIBRARY_EXPORT_FORMAT,
  LIBRARY_LIMITS,
  LibraryEntrySchema,
  isRedactionClean,
  type ErrorDetail,
  type LibraryEntry,
  type LibraryEntryInput,
  type LibraryExport,
  type LibraryImportRequest,
  type LibraryImportResponse,
  type LibraryListQuery,
  type LibraryListResponse,
  type LibrarySummary,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { JsonFileStore } from '../storage/json-file-store.js';

const PersistedLibrarySchema = z.strictObject({
  schemaVersion: z.literal(1),
  entries: z.array(LibraryEntrySchema).max(LIBRARY_LIMITS.maxEntries),
});

export interface LibraryDeps {
  now: () => Date;
  newId: () => string;
}

const FILE_NAME = 'locator-library.json';

function duplicateKey(entry: Pick<LibraryEntryInput, 'strategy' | 'expression' | 'group'>): string {
  return `${entry.strategy}\u0000${entry.expression}\u0000${entry.group.toLowerCase()}`;
}

/** Only the user-editable fields of an entry (used for history snapshots). */
function inputOf(entry: LibraryEntry | LibraryEntryInput): LibraryEntryInput {
  const result: LibraryEntryInput = {
    name: entry.name,
    group: entry.group,
    strategy: entry.strategy,
    expression: entry.expression,
  };
  if (entry.description !== undefined) result.description = entry.description;
  if (entry.score !== undefined) result.score = entry.score;
  if (entry.validation !== undefined) result.validation = entry.validation;
  if (entry.stability !== undefined) result.stability = entry.stability;
  if (entry.inspectionId !== undefined) result.inspectionId = entry.inspectionId;
  return result;
}

function summaryOf(entry: LibraryEntry): LibrarySummary {
  const summary: LibrarySummary & { history?: unknown } = { ...entry };
  delete summary.history;
  return summary;
}

/**
 * Rejects text that redaction would alter (tokens, keys, e-mails...). The library must never
 * become a store of page secrets (architecture §7.12: avoid storing sensitive values).
 */
function assertNoSensitiveContent(input: LibraryEntryInput, pathPrefix = ''): void {
  const details: ErrorDetail[] = [];
  const fields: [string, string | undefined][] = [
    ['name', input.name],
    ['group', input.group],
    ['description', input.description],
    ['expression', input.expression],
  ];
  for (const [field, value] of fields) {
    if (value !== undefined && !isRedactionClean(value)) {
      details.push({
        path: `${pathPrefix}${field}`,
        message: 'looks like a secret, token or e-mail',
      });
    }
  }
  if (details.length > 0) {
    throw new AppError(
      400,
      'LIBRARY_SENSITIVE_CONTENT',
      'Entry contains values that look sensitive; remove them before saving',
      details,
    );
  }
}

/**
 * Persistent locator library (architecture §7.12): one JSON file in the companion data
 * directory, atomic writes, serialised mutations, optimistic concurrency via revisions.
 */
export class LibraryService {
  private readonly store: JsonFileStore;
  private readonly filePath: string;
  private cache: LibraryEntry[] | undefined;
  private readonly deps: LibraryDeps;

  constructor(
    dataDir: string,
    private readonly log: FastifyBaseLogger,
    deps: Partial<LibraryDeps> = {},
  ) {
    this.filePath = join(dataDir, FILE_NAME);
    this.store = new JsonFileStore(this.filePath);
    this.deps = { now: deps.now ?? (() => new Date()), newId: deps.newId ?? randomUUID };
  }

  private async load(): Promise<LibraryEntry[]> {
    if (this.cache) return this.cache;
    let raw: unknown;
    try {
      raw = await this.store.read();
    } catch {
      raw = { invalid: true }; // unreadable JSON: treat as corrupt below
    }
    if (raw === undefined) {
      this.cache = [];
      return this.cache;
    }
    const parsed = PersistedLibrarySchema.safeParse(raw);
    if (parsed.success) {
      this.cache = parsed.data.entries;
      return this.cache;
    }
    // Never overwrite a corrupt file: move it aside so the user can recover it.
    const backup = `${this.filePath}.corrupt-${this.deps.now().getTime()}`;
    await rename(this.filePath, backup).catch(() => undefined);
    this.log.warn({ backupFile: backup }, 'locator library file was invalid; moved aside');
    this.cache = [];
    return this.cache;
  }

  private async save(entries: LibraryEntry[]): Promise<void> {
    await this.store.write({ schemaVersion: 1, entries });
    this.cache = entries;
  }

  private findOrThrow(entries: LibraryEntry[], id: string): LibraryEntry {
    const entry = entries.find((e) => e.id === id);
    if (!entry) throw new AppError(404, 'LIBRARY_ENTRY_NOT_FOUND', 'Library entry not found');
    return entry;
  }

  async list(query: LibraryListQuery): Promise<LibraryListResponse> {
    const entries = await this.load();
    const q = query.q?.toLowerCase();
    const group = query.group?.toLowerCase();
    const filtered = entries
      .filter((e) => (query.strategy ? e.strategy === query.strategy : true))
      .filter((e) => (group ? e.group.toLowerCase() === group : true))
      .filter((e) =>
        q
          ? [e.name, e.group, e.description ?? '', e.expression].some((v) =>
              v.toLowerCase().includes(q),
            )
          : true,
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
    const limit = query.limit ?? LIBRARY_LIMITS.defaultPageSize;
    const offset = query.cursor ? Number(query.cursor) : 0;
    const page = filtered.slice(offset, offset + limit);
    const next = offset + page.length;
    const groups = [...new Set(entries.map((e) => e.group))].sort((a, b) => a.localeCompare(b));
    return {
      items: page.map(summaryOf),
      total: filtered.length,
      ...(next < filtered.length ? { nextCursor: String(next) } : {}),
      groups,
    };
  }

  async get(id: string): Promise<LibraryEntry> {
    return this.findOrThrow(await this.load(), id);
  }

  create(input: LibraryEntryInput): Promise<LibraryEntry> {
    assertNoSensitiveContent(input);
    return this.store.exclusive(async () => {
      const entries = await this.load();
      if (entries.length >= LIBRARY_LIMITS.maxEntries) {
        throw new AppError(
          409,
          'LIBRARY_FULL',
          `The library is full (${LIBRARY_LIMITS.maxEntries} entries)`,
        );
      }
      const key = duplicateKey(input);
      const existing = entries.find((e) => duplicateKey(e) === key);
      if (existing) {
        throw new AppError(
          409,
          'LIBRARY_DUPLICATE',
          `The same locator already exists in group "${existing.group}" (id ${existing.id})`,
        );
      }
      const now = this.deps.now().toISOString();
      const entry: LibraryEntry = {
        ...inputOf(input),
        id: this.deps.newId(),
        revision: 1,
        createdAt: now,
        updatedAt: now,
        history: [],
      };
      await this.save([...entries, entry]);
      return entry;
    });
  }

  /**
   * Full replacement with optimistic concurrency. Changing the strategy or expression clears
   * validation, stability and score: a changed locator has not been validated.
   */
  update(id: string, input: LibraryEntryInput, expectedRevision: number): Promise<LibraryEntry> {
    assertNoSensitiveContent(input);
    return this.store.exclusive(async () => {
      const entries = await this.load();
      const current = this.findOrThrow(entries, id);
      if (current.revision !== expectedRevision) {
        throw new AppError(
          412,
          'VALIDATION_PRECONDITION_FAILED',
          `Entry was modified (current revision ${current.revision}). Re-read and retry.`,
        );
      }
      const key = duplicateKey(input);
      const clash = entries.find((e) => e.id !== id && duplicateKey(e) === key);
      if (clash) {
        throw new AppError(
          409,
          'LIBRARY_DUPLICATE',
          `The same locator already exists (id ${clash.id})`,
        );
      }
      const next = inputOf(input);
      if (next.strategy !== current.strategy || next.expression !== current.expression) {
        delete next.validation;
        delete next.stability;
        delete next.score;
      }
      const updated: LibraryEntry = {
        ...next,
        id,
        revision: current.revision + 1,
        createdAt: current.createdAt,
        updatedAt: this.deps.now().toISOString(),
        history: [
          { revision: current.revision, updatedAt: current.updatedAt, entry: inputOf(current) },
          ...current.history,
        ].slice(0, LIBRARY_LIMITS.maxHistory),
      };
      await this.save(entries.map((e) => (e.id === id ? updated : e)));
      return updated;
    });
  }

  delete(id: string, expectedRevision?: number): Promise<void> {
    return this.store.exclusive(async () => {
      const entries = await this.load();
      const current = this.findOrThrow(entries, id);
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new AppError(
          412,
          'VALIDATION_PRECONDITION_FAILED',
          `Entry was modified (current revision ${current.revision}). Re-read and retry.`,
        );
      }
      await this.save(entries.filter((e) => e.id !== id));
    });
  }

  async exportAll(): Promise<LibraryExport> {
    return {
      format: LIBRARY_EXPORT_FORMAT,
      version: 1,
      exportedAt: this.deps.now().toISOString(),
      entries: await this.load(),
    };
  }

  /** All-or-nothing: any sensitive entry or overflow rejects the whole import. */
  import(request: LibraryImportRequest): Promise<LibraryImportResponse> {
    request.entries.forEach((entry, index) => {
      assertNoSensitiveContent(inputOf(entry), `entries.${index}.`);
    });
    return this.store.exclusive(async () => {
      const entries = await this.load();
      const keys = new Set(entries.map(duplicateKey));
      const now = this.deps.now().toISOString();
      const added: LibraryEntry[] = [];
      let duplicatesSkipped = 0;
      for (const raw of request.entries) {
        const input = inputOf(raw);
        const key = duplicateKey(input);
        if (keys.has(key)) {
          duplicatesSkipped += 1;
          continue;
        }
        keys.add(key);
        added.push({
          ...input,
          id: this.deps.newId(),
          revision: 1,
          createdAt: now,
          updatedAt: now,
          history: [],
        });
      }
      if (entries.length + added.length > LIBRARY_LIMITS.maxEntries) {
        throw new AppError(
          409,
          'LIBRARY_FULL',
          `Import would exceed ${LIBRARY_LIMITS.maxEntries} entries (${entries.length} stored, ${added.length} new)`,
        );
      }
      if (added.length > 0) await this.save([...entries, ...added]);
      return { imported: added.length, duplicatesSkipped, total: entries.length + added.length };
    });
  }
}
