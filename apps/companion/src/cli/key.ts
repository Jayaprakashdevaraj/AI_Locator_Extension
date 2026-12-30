/**
 * Manage provider API keys in the OS credential store without going through HTTP.
 *   npm run key -- set <claude|openai|groq>     prompts for the key (input hidden)
 *   npm run key -- delete <claude|openai|groq>
 *   npm run key -- status
 * The key is read from a hidden prompt (or piped stdin), never from argv, so it does not end up
 * in shell history or process listings.
 */
import { createInterface } from 'node:readline';
import {
  LlmProviderIdSchema,
  REMOTE_LLM_PROVIDERS,
  SetApiKeyRequestSchema,
} from '@ai-locator/shared';
import { loadConfig } from '../config.js';
import { loadDotEnv } from '../env.js';
import { createOsKeyringBackend, KeyStore } from '../llm/key-store.js';

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      // Piped input: read the first line.
      const rl = createInterface({ input: stdin });
      rl.once('line', (line) => {
        rl.close();
        resolve(line.trim());
      });
      rl.once('close', () => {
        resolve('');
      });
      return;
    }
    process.stderr.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          resolve(value.trim());
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          reject(new Error('cancelled'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function run(): Promise<void> {
  loadDotEnv();
  const { dataDir } = loadConfig();
  const backend = await createOsKeyringBackend();
  const keys = new KeyStore(dataDir, backend);
  const [command, providerArg] = process.argv.slice(2);

  if (command === 'status') {
    process.stderr.write(`Credential store: ${keys.kind}\n`);
    for (const provider of REMOTE_LLM_PROVIDERS) {
      const s = await keys.status(provider);
      process.stdout.write(
        `${provider.padEnd(8)} ${s.keyConfigured ? `configured (${s.keyUpdatedAt ?? 'date unknown'})` : 'not set'}\n`,
      );
    }
    return;
  }

  const provider = LlmProviderIdSchema.exclude(['mock']).safeParse(providerArg);
  if ((command !== 'set' && command !== 'delete') || !provider.success) {
    throw new Error(
      'usage: npm run key -- <set|delete> <claude|openai|groq>  |  npm run key -- status',
    );
  }
  if (command === 'delete') {
    const deleted = await keys.delete(provider.data);
    process.stdout.write(
      deleted ? `Deleted the ${provider.data} key.\n` : `No ${provider.data} key was stored.\n`,
    );
    return;
  }
  const apiKey = await readHidden(`Paste the ${provider.data} API key (input hidden): `);
  const parsed = SetApiKeyRequestSchema.safeParse({ apiKey });
  if (!parsed.success)
    throw new Error('That does not look like an API key (length or characters).');
  await keys.set(provider.data, parsed.data.apiKey);
  process.stdout.write(`Stored the ${provider.data} key in ${keys.kind}.\n`);
}

run().catch((err: unknown) => {
  // Never print the key: error messages from KeyStore are ours and contain no input.
  process.stderr.write(`Error: ${err instanceof Error ? err.message : 'unknown error'}\n`);
  process.exit(1);
});
