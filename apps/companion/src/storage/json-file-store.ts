import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Minimal durable JSON file store.
 * - Atomic writes (temp file + rename) so a crash never leaves a half-written file.
 * - Writes are serialised through a promise chain to avoid lost updates within the process.
 */
export class JsonFileStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  /** Returns parsed JSON, or `undefined` if the file does not exist. */
  async read(): Promise<unknown> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      return JSON.parse(raw) as unknown;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  /** Runs `fn` exclusively with respect to other `exclusive` calls on this store. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async write(value: unknown): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temp = `${this.filePath}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    await rename(temp, this.filePath);
  }
}
