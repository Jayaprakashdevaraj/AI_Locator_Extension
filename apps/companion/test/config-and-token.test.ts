import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import {
  createTokenVerifier,
  ensureToken,
  rotateToken,
  tokenFilePath,
} from '../src/security/token-store.js';

describe('loadConfig', () => {
  it('always binds to loopback and applies defaults', () => {
    const config = loadConfig({ LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' });
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(47615);
    expect(config.allowedOrigins).toEqual([]);
  });

  it('accepts valid extension origins', () => {
    const origin = `chrome-extension://${'b'.repeat(32)}`;
    expect(loadConfig({ COMPANION_ALLOWED_ORIGINS: ` ${origin} ` }).allowedOrigins).toEqual([
      origin,
    ]);
  });

  it.each([
    { COMPANION_ALLOWED_ORIGINS: 'https://evil.example' },
    { COMPANION_ALLOWED_ORIGINS: '*' },
    { COMPANION_PORT: '80' },
    { COMPANION_DATA_DIR: 'relative/path' },
    { COMPANION_LOG_LEVEL: 'trace' },
  ])('rejects unsafe configuration %o', (env) => {
    expect(() => loadConfig(env)).toThrow(/Invalid companion configuration/);
  });
});

describe('token store', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ai-locator-token-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('creates a 256-bit base64url token once and reuses it', async () => {
    const first = await ensureToken(dir);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await ensureToken(dir)).toBe(first);
  });

  it('replaces a corrupt token file', async () => {
    await writeFile(tokenFilePath(dir), 'short');
    const token = await ensureToken(dir);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('rotates the token', async () => {
    const first = await ensureToken(dir);
    const second = await rotateToken(dir);
    expect(second).not.toBe(first);
    expect((await readFile(tokenFilePath(dir), 'utf8')).trim()).toBe(second);
  });

  it('verifies tokens of any length without throwing', () => {
    const verify = createTokenVerifier('A'.repeat(43));
    expect(verify('A'.repeat(43))).toBe(true);
    expect(verify('A')).toBe(false);
    expect(verify('')).toBe(false);
  });
});
