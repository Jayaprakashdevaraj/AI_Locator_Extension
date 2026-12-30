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

/** Explains the most common start-up failure instead of printing a raw EADDRINUSE. */
async function portInUseHelp(port: number): Promise<string> {
  let running = 'another program';
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
      signal: AbortSignal.timeout(1500),
      headers: { connection: 'close' },
    });
    await res.body?.cancel();
    if (res.ok) running = 'another AI Locator companion (probably an older build)';
  } catch {
    // Not answering HTTP: some other program holds the port.
  }
  const find =
    process.platform === 'win32'
      ? `PowerShell: Get-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess`
      : `lsof -i :${port}`;
  const stop =
    process.platform === 'win32'
      ? `Stop-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess`
      : `kill <pid from lsof>`;
  return [
    `Port ${port} is already used by ${running}.`,
    'Stop it with Ctrl+C in the terminal where it runs, or:',
    `  find it:  ${find}`,
    `  stop it:  ${stop}`,
    'Then run `npm run companion:start` again.',
  ].join('\n');
}

main().catch(async (err: unknown) => {
  // Logger may not exist yet; print a sanitized message only.
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    let port = 47615;
    try {
      port = loadConfig().port;
    } catch {
      // keep the default
    }
    process.stderr.write(`Companion failed to start.\n${await portInUseHelp(port)}\n`);
    // Let Node exit on its own: process.exit() while a socket closes trips a libuv assertion on
    // Windows. Nothing else keeps the process alive (no server is listening).
    process.exitCode = 1;
    return;
  } else {
    process.stderr.write(
      `Companion failed to start: ${err instanceof Error ? err.message : 'unknown error'}\n`,
    );
  }
  process.exit(1);
});
