/**
 * Writes a Postman environment with baseUrl + token, so no token is ever copied by hand.
 *   npm run companion:postman
 * Import the printed file once in Postman (Environments > Import) and select
 * "AI Locator (local)" in the top-right environment dropdown. An environment overrides
 * collection variables and Globals, so every phase collection uses it.
 *
 * The file holds the bearer token, so it is written to the per-user companion data directory
 * (same protection as the token file), never into the repository. Re-run after `--rotate`.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX } from '@ai-locator/shared';
import { loadConfig } from '../config.js';
import { loadDotEnv } from '../env.js';
import { ensureToken } from '../security/token-store.js';

async function run(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const token = await ensureToken(config.dataDir);
  const environment = {
    id: '7f3c2a10-5b1e-4c8d-9a6f-0a1c0ca70001',
    name: 'AI Locator (local)',
    values: [
      {
        key: 'baseUrl',
        value: `http://127.0.0.1:${config.port}${API_PREFIX}`,
        type: 'default',
        enabled: true,
      },
      { key: 'token', value: token, type: 'secret', enabled: true },
    ],
    _postman_variable_scope: 'environment',
  };
  const dir = join(config.dataDir, 'postman');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'ai-locator-local.postman_environment.json');
  await writeFile(file, `${JSON.stringify(environment, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  process.stdout.write(
    [
      `Postman environment written to:`,
      `  ${file}`,
      '',
      'In Postman: Environments (left sidebar) > Import > choose that file,',
      'then pick "AI Locator (local)" in the environment dropdown (top right, says "No Environment").',
      'Run any phase collection; nothing else needs to be set.',
      '',
    ].join('\n'),
  );
}

run().catch((err: unknown) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : 'unknown error'}\n`);
  process.exit(1);
});
