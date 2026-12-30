// Builds every Postman collection in docs/postman with ONE set of rules:   npm run postman:build
//
//  - No collection defines `token`: it comes from the "AI Locator (local)" environment
//    (`npm run companion:postman`) or a Global. Environments override collection variables.
//  - The token is trimmed before sending (a copied line break makes a request unsendable) and a
//    missing / wrong token becomes a readable failing test, never "Request could not be sent".
//  - Contract checks accept the phase's version or newer, so old collections keep working.
//  - Settings bodies are upgraded to the current settings shape.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const docs = join(root, 'docs/postman');
const { DEFAULT_SETTINGS } = await import(
  pathToFileURL(join(root, 'packages/shared/dist/index.js')).href
);

// 1. Regenerate the generated collections.
execFileSync(
  process.execPath,
  [join(here, 'phase-3.mjs'), join(docs, 'phase-3.postman_collection.json')],
  { stdio: 'inherit' },
);
execFileSync(
  process.execPath,
  [
    join(root, 'node_modules/tsx/dist/cli.mjs'),
    join(here, 'phase-4.mts'),
    join(docs, 'phase-4.postman_collection.json'),
    join(root, 'apps/companion/test/fixtures/codegen-sample.ts'),
  ],
  { stdio: 'inherit', cwd: join(root, 'apps/companion') },
);

// 2. Common collection-level scripts.
const COMMON_PRE = [
  '// --- common (scripts/postman/build.mjs) ---',
  '// Token: from the "AI Locator (local)" environment (npm run companion:postman) or a Global.',
  "const rawToken = pm.variables.get('token');",
  "const cleanToken = (rawToken || '').trim();",
  '// Copy-pasted tokens often carry an invisible line break, which makes a request unsendable.',
  "pm.variables.set('token', cleanToken);",
  "pm.variables.set('tokenProblem', /^[A-Za-z0-9_-]{43}$/.test(cleanToken) ? '' : cleanToken === '' || cleanToken === 'PASTE_TOKEN_HERE' ? 'missing' : 'malformed');",
  "pm.variables.set('nowIso', new Date().toISOString());",
  '// --- end common ---',
];
const COMMON_TEST = [
  '// --- common (scripts/postman/build.mjs) ---',
  'const auth = pm.request.auth;',
  // Requests that use the shared token (deliberate bad-token tests use other literals and are skipped).
  "const sent = auth && auth.type === 'bearer' ? String(auth.parameters().get('token') || '') : null;",
  "const usesToken = sent !== null && (sent.includes('{{token}}') || sent.trim() === pm.variables.get('token'));",
  "const problem = pm.variables.get('tokenProblem');",
  'if (usesToken && (problem || pm.response.code === 401)) {',
  "  const why = problem === 'missing' ? 'no token was found' : problem === 'malformed' ? 'the token is not the 43-character value' : 'the companion rejected the token (HTTP 401)';",
  "  pm.test('TOKEN: ' + why + '. Fix: run `npm run companion:postman`, import the file it prints as an environment, and select \"AI Locator (local)\" (top right).', () => pm.expect.fail(problem || 'unauthorized'));",
  '}',
  '// --- end common ---',
];

/** Removes earlier token handling from a script, keeping anything else (e.g. fake test values). */
function stripTokenLines(lines) {
  const out = [];
  let skipping = false;
  for (const line of lines) {
    if (line.includes('--- common (')) skipping = true;
    if (!skipping) {
      const tokenish =
        /pm\.variables\.(get|set)\('token'/.test(line) ||
        /Variable token is|token is missing or invalid|line break, which makes|401: the companion rejected/.test(
          line,
        ) ||
        (/^\s*['"]?\}['"]?,?$/.test(line) &&
          out.length > 0 &&
          /if \(!?\/?\^?\[A-Za-z0-9_-\]\{43\}|t\.length !== 43|t === ''/.test(
            out[out.length - 1] ?? '',
          ));
      if (
        !tokenish &&
        !/^\s*if \((!\/\^\[A-Za-z0-9_-\]\{43\}\$\/\.test\(t\)|t\.length !== 43|t === '')/.test(line)
      )
        out.push(line);
    }
    if (line.includes('--- end common ---')) skipping = false;
  }
  return out;
}

function setCollectionEvent(c, listen, common) {
  c.event = c.event ?? [];
  let ev = c.event.find((e) => e.listen === listen);
  if (!ev) {
    ev = { listen, script: { type: 'text/javascript', exec: [] } };
    c.event.push(ev);
  }
  ev.script.exec = [...common, ...stripTokenLines(ev.script.exec ?? [])];
}

function walk(items, fn) {
  for (const item of items) {
    if (item.item) walk(item.item, fn);
    else fn(item);
  }
}

/** Fills settings fields added after a collection was written; leaves deliberate errors alone. */
function upgradeSettingsBody(raw) {
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return raw; // e.g. the malformed-JSON test or {{dynamicBody}}
  }
  if (typeof body !== 'object' || body === null || !body.llm || !body.defaults || !body.privacy)
    return raw;
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS.llm)) {
    if (!(key in body.llm)) body.llm[key] = structuredClone(value);
  }
  return JSON.stringify(body, null, 2);
}

const PHASE_CONTRACT = { 0: '1.0', 1: '1.1', 2: '1.2', 3: '1.3', 4: '1.4' };

for (const phase of [0, 1, 2, 3, 4]) {
  const file = join(docs, `phase-${phase}.postman_collection.json`);
  const c = JSON.parse(readFileSync(file, 'utf8'));

  c.variable = (c.variable ?? []).filter((v) => v.key !== 'token');
  if (!c.variable.some((v) => v.key === 'baseUrl'))
    c.variable.unshift({ key: 'baseUrl', value: 'http://127.0.0.1:47615/api/v1' });
  setCollectionEvent(c, 'prerequest', COMMON_PRE);
  setCollectionEvent(c, 'test', COMMON_TEST);

  c.info.description = [
    'SETUP (once): run `npm run companion:postman`, import the file it prints via Environments > Import, and select "AI Locator (local)" in the top-right environment dropdown. Start the companion with `npm run companion:start`.',
    (c.info.description ?? '')
      .replace(/Run `npm run companion:token`[^.]*\.\s*/g, '')
      .replace(/Uses the GLOBAL variable `token`[^.]*\.\s*/g, '')
      .replace(/Set a GLOBAL variable `token`[^.]*\.\s*This collection[^.]*\.\s*/g, '')
      .replace(/Paste `npm run companion:token`[^.]*\.\s*/g, ''),
  ].join(' ');

  walk(c.item, (item) => {
    // Contract checks: this phase's version or newer.
    for (const ev of item.event ?? []) {
      ev.script.exec = ev.script.exec.map((line) => {
        const exact =
          /pm\.test\('contract ([\d.]+)', \(\) => pm\.expect\(pm\.response\.json\(\)\.contractVersion\)\.to\.eql\('([\d.]+)'\)\);/.exec(
            line,
          );
        if (!exact) return line;
        const [maj, min] = (PHASE_CONTRACT[phase] ?? exact[2]).split('.');
        return `pm.test('contract ${maj}.${min}.0 or newer (restart the companion if this fails)', () => { const [a, b] = pm.response.json().contractVersion.split('.').map(Number); pm.expect(a === ${maj} && b >= ${min}).to.eql(true); });`;
      });
    }
    const req = item.request;
    if (
      req?.body?.mode === 'raw' &&
      /\/settings$/.test(req.url?.raw ?? '') &&
      req.method === 'PUT'
    ) {
      req.body.raw = upgradeSettingsBody(req.body.raw);
    }
  });

  writeFileSync(file, `${JSON.stringify(c, null, 2)}\n`);
  console.log(`normalised phase-${phase}`);
}
