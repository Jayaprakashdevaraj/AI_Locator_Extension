// Serves docs/fixtures for manual browser testing on TWO origins (loopback only):
//   http://127.0.0.1:8080  -> main test page
//   http://localhost:8081  -> used as a cross-origin iframe source
// Read-only, GET/HEAD only, no directory listing, path traversal rejected.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../docs/fixtures', import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function send(res, status, text) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  res.end(text);
}

async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (pathname === '/') pathname = '/phase-1-test-page.html';
  const file = resolve(join(ROOT, normalize(pathname)));
  if (!file.startsWith(ROOT + sep)) return send(res, 403, 'Forbidden');
  const type = TYPES[extname(file)];
  if (!type) return send(res, 404, 'Not found');
  try {
    const info = await stat(file);
    if (!info.isFile()) return send(res, 404, 'Not found');
  } catch {
    return send(res, 404, 'Not found');
  }
  res.writeHead(200, {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

for (const port of [8080, 8081]) {
  createServer((req, res) => {
    handler(req, res).catch(() => send(res, 500, 'Internal error'));
  }).listen(port, '127.0.0.1', () => {
    process.stdout.write(
      `Fixtures: http://${port === 8080 ? '127.0.0.1' : 'localhost'}:${port}/\n`,
    );
  });
}
