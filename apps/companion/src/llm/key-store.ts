import { join } from 'node:path';
import { z } from 'zod';
import { LLM_PROVIDERS, type LlmProviderId } from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { JsonFileStore } from '../storage/json-file-store.js';

/**
 * Provider API keys live ONLY in the OS credential store (ADR-003): Windows Credential Manager,
 * macOS Keychain, or the Secret Service on Linux. Nothing here ever returns a key over HTTP;
 * `get` is used only by the gateway, immediately before a provider call.
 *
 * A small metadata file records WHEN a key was set (never the key or any part of it), because
 * credential stores do not expose timestamps portably.
 */
export interface SecretBackend {
  readonly kind: string;
  set(account: string, secret: string): Promise<void>;
  get(account: string): Promise<string | null>;
  delete(account: string): Promise<boolean>;
}

export const KEYRING_SERVICE = 'ai-locator-companion';

/** OS keyring via @napi-rs/keyring, loaded lazily so a missing native module degrades cleanly. */
export async function createOsKeyringBackend(): Promise<SecretBackend | null> {
  try {
    const { AsyncEntry } = await import('@napi-rs/keyring');
    const entry = (account: string) => new AsyncEntry(KEYRING_SERVICE, account);
    return {
      kind:
        process.platform === 'win32'
          ? 'windows-credential-manager'
          : `os-keyring:${process.platform}`,
      set: (account, secret) => entry(account).setPassword(secret),
      get: (account) => entry(account).getPassword(),
      delete: (account) => entry(account).deleteCredential(),
    };
  } catch {
    return null;
  }
}

/** In-memory backend for automated tests only. */
export function createMemoryBackend(): SecretBackend {
  const secrets = new Map<string, string>();
  return {
    kind: 'memory (tests only)',
    set: (account, secret) => {
      secrets.set(account, secret);
      return Promise.resolve();
    },
    get: (account) => Promise.resolve(secrets.get(account) ?? null),
    delete: (account) => Promise.resolve(secrets.delete(account)),
  };
}

const MetaSchema = z.strictObject({
  schemaVersion: z.literal(1),
  keys: z.partialRecord(z.enum(LLM_PROVIDERS), z.strictObject({ updatedAt: z.iso.datetime() })),
});

/** Expected key prefixes catch the most common mistake: pasting another provider's key. */
const KEY_PREFIX: Partial<Record<LlmProviderId, RegExp>> = {
  claude: /^sk-ant-/,
  openai: /^sk-/,
  groq: /^gsk_/,
};

export class KeyStore {
  private readonly meta: JsonFileStore;

  constructor(
    dataDir: string,
    private readonly backend: SecretBackend | null,
  ) {
    this.meta = new JsonFileStore(join(dataDir, 'llm-keys.meta.json'));
  }

  get available(): boolean {
    return this.backend !== null;
  }

  get kind(): string {
    return this.backend?.kind ?? 'unavailable';
  }

  validateFormat(provider: LlmProviderId, apiKey: string): void {
    const prefix = KEY_PREFIX[provider];
    if (prefix && !prefix.test(apiKey)) {
      throw new AppError(
        400,
        'LLM_INVALID_KEY_FORMAT',
        `This does not look like a ${provider} API key (unexpected prefix)`,
      );
    }
  }

  async set(provider: LlmProviderId, apiKey: string): Promise<string> {
    const backend = this.require();
    this.validateFormat(provider, apiKey);
    try {
      await backend.set(provider, apiKey);
    } catch {
      throw unavailable();
    }
    const updatedAt = new Date().toISOString();
    await this.meta.exclusive(async () => {
      const current = await this.readMeta();
      await this.meta.write({ ...current, keys: { ...current.keys, [provider]: { updatedAt } } });
    });
    return updatedAt;
  }

  /** The key, or null when none is stored. Callers must never log or return it. */
  async get(provider: LlmProviderId): Promise<string | null> {
    const backend = this.require();
    try {
      return await backend.get(provider);
    } catch {
      throw unavailable();
    }
  }

  async delete(provider: LlmProviderId): Promise<boolean> {
    const backend = this.require();
    let deleted: boolean;
    try {
      deleted = await backend.delete(provider);
    } catch {
      throw unavailable();
    }
    await this.meta.exclusive(async () => {
      const current = await this.readMeta();
      const keys = Object.fromEntries(
        Object.entries(current.keys).filter(([name]) => name !== provider),
      );
      await this.meta.write({ ...current, keys });
    });
    return deleted;
  }

  /** Metadata only (no secret). A provider is "configured" when the backend holds a key. */
  async status(
    provider: LlmProviderId,
  ): Promise<{ keyConfigured: boolean; keyUpdatedAt: string | null }> {
    if (!this.backend) return { keyConfigured: false, keyUpdatedAt: null };
    let present: boolean;
    try {
      present = (await this.backend.get(provider)) !== null;
    } catch {
      return { keyConfigured: false, keyUpdatedAt: null };
    }
    const meta = await this.readMeta();
    return {
      keyConfigured: present,
      keyUpdatedAt: present ? (meta.keys[provider]?.updatedAt ?? null) : null,
    };
  }

  private require(): SecretBackend {
    if (!this.backend) throw unavailable();
    return this.backend;
  }

  private async readMeta(): Promise<z.infer<typeof MetaSchema>> {
    const parsed = MetaSchema.safeParse(await this.meta.read().catch(() => undefined));
    return parsed.success ? parsed.data : { schemaVersion: 1, keys: {} };
  }
}

function unavailable(): AppError {
  return new AppError(
    503,
    'LLM_KEYSTORE_UNAVAILABLE',
    'The OS credential store is not available, so API keys cannot be stored or read',
  );
}
