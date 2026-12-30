import { join } from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import {
  DEFAULT_SETTINGS,
  SettingsSchema,
  type Settings,
  type SettingsResponse,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { JsonFileStore } from '../storage/json-file-store.js';

const PersistedSettingsSchema = z
  .object({
    schemaVersion: z.literal(2),
    revision: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime(),
    settings: SettingsSchema,
  })
  .strict();

/**
 * v1 (Phase 0-2) had no llm.models / allowFallback / claudeRefusalFallback / budget.
 * Upgrade by filling the new fields with defaults; the result is validated like any input.
 */
function migrate(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const doc = raw as { schemaVersion?: unknown; settings?: { llm?: Record<string, unknown> } };
  if (doc.schemaVersion !== 1 || typeof doc.settings?.llm !== 'object') return raw;
  return {
    ...doc,
    schemaVersion: 2,
    settings: {
      ...doc.settings,
      llm: { ...structuredClone(DEFAULT_SETTINGS.llm), ...doc.settings.llm },
    },
  };
}

/** Checks that need companion state (catalogue, enabled providers). Throws AppError. */
export type SettingsValidator = (settings: Settings) => void;

export class SettingsService {
  private readonly store: JsonFileStore;

  constructor(
    dataDir: string,
    private readonly log: FastifyBaseLogger,
    private readonly validate: SettingsValidator = () => undefined,
  ) {
    this.store = new JsonFileStore(join(dataDir, 'settings.json'));
  }

  async get(): Promise<SettingsResponse> {
    const raw = await this.store.read();
    if (raw === undefined) {
      return { revision: 0, updatedAt: null, settings: structuredClone(DEFAULT_SETTINGS) };
    }
    const parsed = PersistedSettingsSchema.safeParse(migrate(raw));
    if (!parsed.success) {
      // Never crash or silently overwrite on a corrupt file; serve safe defaults until next save.
      this.log.warn('settings file is invalid; serving defaults until the next successful update');
      return { revision: 0, updatedAt: null, settings: structuredClone(DEFAULT_SETTINGS) };
    }
    const { revision, updatedAt, settings } = parsed.data;
    return { revision, updatedAt, settings };
  }

  /**
   * Replaces settings. If `expectedRevision` is supplied (from If-Match) and does not match the
   * stored revision, the update is rejected to prevent lost updates (optimistic concurrency).
   */
  replace(settings: Settings, expectedRevision?: number): Promise<SettingsResponse> {
    this.validate(settings);
    return this.store.exclusive(async () => {
      const current = await this.get();
      if (expectedRevision !== undefined && expectedRevision !== current.revision) {
        throw new AppError(
          412,
          'VALIDATION_PRECONDITION_FAILED',
          `Settings were modified (current revision ${current.revision}). Re-read and retry.`,
        );
      }
      const next = {
        schemaVersion: 2 as const,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        settings,
      };
      await this.store.write(next);
      return { revision: next.revision, updatedAt: next.updatedAt, settings: next.settings };
    });
  }
}
