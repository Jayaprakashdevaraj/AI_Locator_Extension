import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Loads `.env` from the current working directory if present (Node built-in, no dependency). */
export function loadDotEnv(): void {
  const path = resolve(process.cwd(), '.env');
  if (existsSync(path)) process.loadEnvFile(path);
}
