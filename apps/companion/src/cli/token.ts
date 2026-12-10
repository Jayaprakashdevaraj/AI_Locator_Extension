/**
 * Prints the companion bearer token for local manual testing (Postman).
 * Usage:  npm run companion:token            -> print (creating if missing)
 *         npm run companion:token -- --rotate -> issue a new token (restart the companion after)
 * The token is written to stdout only; it is never logged by the server.
 */
import { loadConfig } from '../config.js';
import { loadDotEnv } from '../env.js';
import { ensureToken, rotateToken, tokenFilePath } from '../security/token-store.js';

async function run(): Promise<void> {
  loadDotEnv();
  const { dataDir } = loadConfig();
  const rotate = process.argv.includes('--rotate');
  const token = rotate ? await rotateToken(dataDir) : await ensureToken(dataDir);
  process.stderr.write(`Token file: ${tokenFilePath(dataDir)}${rotate ? ' (rotated)' : ''}\n`);
  process.stdout.write(`${token}\n`);
}

run().catch((err: unknown) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : 'unknown error'}\n`);
  process.exit(1);
});
