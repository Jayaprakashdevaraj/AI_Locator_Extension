import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { loadDotEnv } from './env.js';
import { ensureToken, tokenFilePath } from './security/token-store.js';

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const token = await ensureToken(config.dataDir);
  const app = await buildApp({ config, token });

  const shutdown = (signal: string): void => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      tokenFile: tokenFilePath(config.dataDir),
      allowedOrigins: config.allowedOrigins,
    },
    'companion ready (run `npm run companion:token` to print the bearer token)',
  );
  if (config.allowedOrigins.length === 0) {
    app.log.warn(
      'COMPANION_ALLOWED_ORIGINS is empty: the extension can pair but every save/sync will be ' +
        'rejected with 403. Copy the extension ID from chrome://extensions into ' +
        'apps/companion/.env as COMPANION_ALLOWED_ORIGINS=chrome-extension://<id> and restart.',
    );
  }
}

main().catch((err: unknown) => {
  // Logger may not exist yet; print a sanitized message only.
  process.stderr.write(
    `Companion failed to start: ${err instanceof Error ? err.message : 'unknown error'}\n`,
  );
  process.exit(1);
});
