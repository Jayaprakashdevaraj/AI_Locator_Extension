// Generates docs/postman/phase-4.postman_collection.json.
// Run via: npm run postman:build (needs tsx; imports the Phase 4 test fixture).
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [out, fixturePath] = process.argv.slice(2) as [string, string];
const { SAMPLE_PLAN, SAMPLE_ELEMENTS, SAMPLE_LOCATORS } = (await import(
  pathToFileURL(fixturePath).href
)) as Record<string, any>;

const bearer = { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] };
const url = (path: string) => {
  const [p, q] = path.split('?') as [string, string | undefined];
  return {
    raw: `{{baseUrl}}${path}`,
    host: ['{{baseUrl}}'],
    path: p.split('/').filter(Boolean),
    ...(q
      ? { query: q.split('&').map((kv) => ({ key: kv.split('=')[0], value: kv.split('=')[1] })) }
      : {}),
  };
};
interface Opts {
  body?: unknown;
  tests?: string[];
  pre?: string[];
  description?: string;
}
function req(
  name: string,
  method: string,
  path: string,
  { body, tests = [], pre, description }: Opts = {},
) {
  const event: object[] = [];
  if (pre) event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: pre } });
  if (tests.length) {
    const guarded = [
      'try {',
      ...tests.map((l) => `  ${l}`),
      '} catch (e) {',
      "  pm.test('response had the expected shape', () => pm.expect.fail(String(e.message) + ' (HTTP ' + pm.response.code + ')'));",
      '}',
    ];
    event.push({ listen: 'test', script: { type: 'text/javascript', exec: guarded } });
  }
  const request: Record<string, unknown> = {
    auth: bearer,
    method,
    header: [] as object[],
    url: url(path),
  };
  if (description) request.description = description;
  if (body !== undefined) {
    (request.header as object[]).push({ key: 'Content-Type', value: 'application/json' });
    request.body = {
      mode: 'raw',
      raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    };
  }
  return { name, event, request };
}
const status = (n: number) => `pm.test('status is ${n}', () => pm.response.to.have.status(${n}));`;
const code = (c: string) =>
  `pm.test('error code ${c}', () => pm.expect(pm.response.json().error.code).to.eql('${c}'));`;

function settingsPatch(patch: string[]) {
  return [
    "pm.sendRequest({ url: pm.variables.get('baseUrl') + '/settings', method: 'GET', header: { authorization: 'Bearer ' + pm.variables.get('token') } }, (err, res) => {",
    '  if (err) { console.error(err); return; }',
    '  const r = res.json();',
    '  const s = r.settings;',
    ...patch.map((l) => `  ${l}`),
    "  pm.variables.set('dynamicBody', JSON.stringify(s));",
    "  pm.request.headers.upsert({ key: 'If-Match', value: '\"' + r.revision + '\"' });",
    '});',
  ];
}
const putSettings = (name: string, patch: string[]) =>
  req(name, 'PUT', '/settings', {
    body: '{{dynamicBody}}',
    pre: settingsPatch(patch),
    tests: [status(200)],
  });

// Elements as captured (no elementId; the companion assigns ids).
const captured = SAMPLE_ELEMENTS.map((e) => {
  const copy: Record<string, unknown> = { ...e, captureId: '{{$guid}}', capturedAt: '{{nowIso}}' };
  delete copy.elementId;
  return copy;
});
const elementRefs = SAMPLE_LOCATORS.map((locator, i) => ({ elementId: `{{e${i + 1}}}`, locator }));

/** A render/plan body with the sample plan; `mutate` is JS run in a pre-request on `b`. */
function bodyScript(kind: 'render' | 'plan' | 'preview', mutate: string[] = []) {
  const base: Record<string, unknown> = { inspectionId: '{{inspectionId}}', elements: elementRefs };
  if (kind === 'render') base.plan = SAMPLE_PLAN;
  else
    base.instruction =
      'Generate a login Scenario Outline with valid and invalid users and check the error message';
  return [
    `const b = ${JSON.stringify(base)};`,
    "const fill = (v) => typeof v === 'string' ? pm.variables.replaceIn(v) : v;",
    'b.inspectionId = fill(b.inspectionId);',
    'b.elements = b.elements.map((e) => ({ ...e, elementId: fill(e.elementId) }));',
    ...mutate,
    "pm.variables.set('dynamicBody', JSON.stringify(b));",
  ];
}
const render = (name: string, mutate: string[], tests: string[], description?: string) =>
  req(name, 'POST', '/codegen/render', {
    body: '{{dynamicBody}}',
    pre: bodyScript('render', mutate),
    tests,
    ...(description ? { description } : {}),
  });

const EXISTING_STEPS = [
  'package com.example.steps;',
  '',
  'import io.cucumber.java.en.Given;',
  '',
  'public class CommonSteps {',
  '    @Given("the user is on the login page")',
  '    public void onLoginPage() {',
  '    }',
  '',
  '    /* @When("commented out")',
  '    public void ignored() {} */',
  '',
  '    @Then("^the page title is \\"([^\\"]*)\\"$")',
  '    public void titleIs(String title) {',
  '    }',
  '}',
].join('\n');
const EXISTING_PAGE =
  'package com.example.pages;\n\npublic class LoginPage {\n    public void enterUsername(String username) {\n    }\n}\n';
const BASE_PAGE =
  'package com.example.support;\n\npublic abstract class BasePage {\n    protected void click(By locator) {\n    }\n\n    protected void type(By locator, String text) {\n    }\n}\n';

const file = (kind: string) =>
  `const f = pm.response.json().files.find((x) => x.kind === '${kind}'); const c = f ? f.content : '';`;

const collection = {
  info: {
    name: 'AI Locator Companion - Phase 4 (Selenium Java POM + Cucumber)',
    description:
      'Uses the GLOBAL variable `token` (Postman bottom bar > Globals) = output of `npm run companion:token`. Start the companion with COMPANION_ENABLE_MOCK_PROVIDER=true. Run folders 0-6 in order. Folder 3 (render) needs no AI and no key. Requests built by pre-request scripts show {{dynamicBody}} in the body tab.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://127.0.0.1:47615/api/v1' },
    { key: 'inspectionId', value: '' },
    { key: 'e1', value: '' },
    { key: 'e2', value: '' },
    { key: 'e3', value: '' },
    { key: 'e4', value: '' },
    { key: 'consent', value: '' },
  ],
  event: [
    {
      listen: 'test',
      script: {
        type: 'text/javascript',
        exec: [],
      },
    },
    {
      listen: 'prerequest',
      script: {
        type: 'text/javascript',
        exec: ["pm.variables.set('nowIso', new Date().toISOString());"],
      },
    },
  ],
  item: [
    {
      name: '0. Pairing',
      item: [
        req('0.1 Handshake (contract >= 1.4.0, codegen capability)', 'POST', '/system/handshake', {
          tests: [
            status(200),
            "const [maj, min] = pm.response.json().contractVersion.split('.').map(Number);",
            "pm.test('contract 1.4.0 or newer (restart the companion if this fails)', () => pm.expect(maj === 1 && min >= 4).to.eql(true));",
            "pm.test('codegen capability', () => pm.expect(pm.response.json().capabilities).to.include('codegen-java-cucumber'));",
          ],
        }),
      ],
    },
    {
      name: '1. Inspection with 4 login elements',
      item: [
        req('1.1 Create inspection', 'POST', '/inspections', {
          body: { label: 'Phase 4 login' },
          tests: [
            status(201),
            "pm.collectionVariables.set('inspectionId', pm.response.json().inspectionId);",
          ],
        }),
        req(
          '1.2 Add username, password, login button, error message',
          'POST',
          '/inspections/{{inspectionId}}/elements',
          {
            body: { elements: captured },
            tests: [
              status(200),
              'const a = pm.response.json().added;',
              "pm.test('4 added', () => pm.expect(a.length).to.eql(4));",
              "a.forEach((x, i) => pm.collectionVariables.set('e' + (i + 1), x.elementId));",
            ],
          },
        ),
      ],
    },
    {
      name: '2. Existing code (parsed locally)',
      item: [
        req('2.1 Parse pasted step definitions', 'POST', '/codegen/existing/parse', {
          body: { existing: { files: [{ name: 'CommonSteps.java', content: EXISTING_STEPS }] } },
          tests: [
            status(200),
            'const b = pm.response.json();',
            "pm.test('2 steps (commented-out one ignored)', () => pm.expect(b.steps.map(s => s.pattern)).to.eql(['the user is on the login page', '^the page title is \"([^\"]*)\"$']));",
            "pm.test('regex step flagged', () => pm.expect(b.steps[1].kind).to.eql('regex'));",
          ],
        }),
        req('2.2 Too much pasted code -> 400', 'POST', '/codegen/existing/parse', {
          body: '{{dynamicBody}}',
          pre: [
            "pm.variables.set('dynamicBody', JSON.stringify({ existing: { files: [0,1,2,3].map((i) => ({ name: 'F' + i + '.java', content: 'x'.repeat(90000) })) } }));",
          ],
          tests: [status(400)],
        }),
      ],
    },
    {
      name: '3. Render a plan (deterministic, no AI, no cost)',
      item: [
        render(
          '3.1 Default conventions: feature + page + steps',
          [],
          [
            status(200),
            'const b = pm.response.json();',
            "pm.test('3 files', () => pm.expect(b.files.map(f => f.path)).to.eql(['src/test/resources/features/user-login.feature', 'src/test/java/com/example/pages/LoginPage.java', 'src/test/java/com/example/steps/LoginSteps.java']));",
            file('page-object'),
            "pm.test('By locators + explicit waits', () => { pm.expect(c).to.include('private final By usernameInput = By.id(\"username\");'); pm.expect(c).to.include('ExpectedConditions.visibilityOfElementLocated'); });",
            "const s = b.files.find(x => x.kind === 'step-definitions').content;",
            "pm.test('PicoContainer holder', () => pm.expect(s).to.include('public LoginSteps(DriverContext driverContext)'));",
            "pm.test('assertion wired to page method', () => pm.expect(s).to.include('assertEquals(expected, loginPage().getErrorMessage());'));",
            'const feat = b.files[0].content;',
            "pm.test('Scenario Outline + Examples + DataTable', () => { pm.expect(feat).to.include('Scenario Outline: Login attempts'); pm.expect(feat).to.include('Examples:'); pm.expect(feat).to.include('| carol    | TODO     |'); });",
            "pm.test('pipes escaped in Examples', () => pm.expect(feat).to.include('bob\\\\|x'));",
            "pm.test('every step traced', () => pm.expect(b.traceability.length).to.eql(7));",
            "pm.test('assumptions + questions kept', () => { pm.expect(b.assumptions.length).to.eql(1); pm.expect(b.clarifications).to.include('What is the login page URL?'); });",
          ],
        ),
        render(
          '3.2 PageFactory + static DriverManager',
          [
            "b.conventions = { locatorStyle: 'page-factory', driver: { mode: 'static-accessor', accessorClass: 'com.example.support.DriverManager', getter: 'getDriver' } };",
          ],
          [
            status(200),
            file('page-object'),
            "pm.test('@FindBy fields', () => pm.expect(c).to.include('@FindBy(id = \"username\")'));",
            "const s = pm.response.json().files.find(x => x.kind === 'step-definitions').content;",
            "pm.test('static accessor', () => pm.expect(s).to.include('new LoginPage(DriverManager.getDriver())'));",
          ],
        ),
        render(
          '3.3 Reuse an existing step (no duplicate generated)',
          [
            `b.existing = { files: [{ name: 'CommonSteps.java', content: ${JSON.stringify(EXISTING_STEPS)} }] };`,
          ],
          [
            status(200),
            'const b = pm.response.json();',
            "const s = b.files.find(x => x.kind === 'step-definitions').content;",
            "pm.test('existing step not regenerated', () => pm.expect(s).to.not.include('the user is on the login page'));",
            "pm.test('reuse reported', () => pm.expect(b.reuse.some(r => r.kind === 'step-definition')).to.eql(true));",
            "pm.test('background traced to existing method', () => pm.expect(b.traceability[0].stepDefinition).to.include({ source: 'existing', methodName: 'onLoginPage' }));",
          ],
        ),
        render(
          '3.4 Existing LoginPage -> additions only',
          [
            `b.existing = { files: [{ name: 'LoginPage.java', content: ${JSON.stringify(EXISTING_PAGE)} }] };`,
          ],
          [
            status(200),
            "const p = pm.response.json().files.find(x => x.kind === 'page-object');",
            "pm.test('additions mode', () => pm.expect(p.mode).to.eql('additions'));",
            "pm.test('existing method not repeated', () => pm.expect(p.content).to.not.include('public void enterUsername'));",
          ],
        ),
        render(
          '3.5 Base page helpers reused',
          [
            `b.existing = { files: [{ name: 'BasePage.java', content: ${JSON.stringify(BASE_PAGE)} }] };`,
            "b.conventions = { basePage: { className: 'com.example.support.BasePage', driverField: 'driver', waitField: 'wait' } };",
          ],
          [
            status(200),
            file('page-object'),
            "pm.test('extends BasePage and calls its helpers', () => { pm.expect(c).to.include('extends BasePage'); pm.expect(c).to.include('click(logInButton);'); pm.expect(c).to.include('type(usernameInput, username);'); });",
          ],
        ),
        render(
          '3.6 Only the feature file',
          ["b.outputs = ['feature'];"],
          [
            status(200),
            "pm.test('1 file', () => pm.expect(pm.response.json().files.length).to.eql(1));",
            "pm.test('warns about page methods not generated', () => pm.expect(pm.response.json().warnings.join(' ')).to.include('Page class output was not selected'));",
          ],
        ),
        render(
          '3.7 Hostile locator text stays inside a Java string',
          [
            "b.elements[2].locator = { strategy: 'css', expression: '[title=\"x\\\\\"); System.exit(1); //\"]' };",
          ],
          [
            status(200),
            file('page-object'),
            'pm.test(\'escaped\', () => pm.expect(c).to.include(\'By.cssSelector("[title=\\\\"x\\\\\\\\\\\\"); System.exit(1); //\\\\"]")\'));',
          ],
        ),
        render(
          '3.8 Inconsistent plan -> 422 with exact paths',
          [
            "b.plan.pageMethods[1].elementRef = 'E9';",
            "b.plan.scenarios[1].steps.push({ keyword: 'Then', text: 'nobody defined this', dataTable: null });",
          ],
          [
            status(422),
            code('GEN_PLAN_INCONSISTENT'),
            "const d = pm.response.json().error.details.map(x => x.path + ': ' + x.message).join(' | ');",
            "pm.test('unknown element named', () => pm.expect(d).to.include('unknown element E9'));",
            "pm.test('unmatched step named', () => pm.expect(d).to.include('no step definition matches'));",
          ],
        ),
        render(
          '3.9 Ambiguous step definitions -> 422',
          [
            "b.plan.stepDefinitions.push({ ...b.plan.stepDefinitions[3], methodName: 'dup', pattern: 'the user clicks {word} in' });",
          ],
          [
            status(422),
            "pm.test('ambiguous', () => pm.expect(JSON.stringify(pm.response.json().error.details)).to.include('ambiguous'));",
          ],
        ),
        render(
          '3.10 Unsafe package name -> 400',
          ["b.conventions = { pagesPackage: 'com.example;import evil' };"],
          [status(400)],
        ),
        render(
          '3.11 Element not in the inspection -> 404',
          ["b.elements[0].elementId = '00000000-0000-4000-8000-000000000000';"],
          [status(404), code('INSPECT_ELEMENT_NOT_FOUND')],
        ),
      ],
    },
    {
      name: '4. Preview + plan with the mock provider',
      item: [
        putSettings('4.1 Use mock provider (mock-ok), consent on', [
          "s.llm.primaryProvider = 'mock';",
          's.llm.secondaryProvider = null;',
          "s.llm.models.mock = 'mock-ok';",
          's.privacy.requireConsentBeforeAiTransmission = true;',
        ]),
        req(
          '4.2 Preview (nothing sent): payload has elements + existing steps',
          'POST',
          '/codegen/preview',
          {
            body: '{{dynamicBody}}',
            pre: bodyScript('preview', [
              `b.existing = { files: [{ name: 'CommonSteps.java', content: ${JSON.stringify(EXISTING_STEPS)} }] };`,
            ]),
            tests: [
              status(200),
              'const b = pm.response.json();',
              "pm.test('elements E1-E4 sent', () => pm.expect(b.elements.map(e => e.ref)).to.eql(['E1','E2','E3','E4']));",
              "pm.test('existing step patterns summarised, not raw code', () => { pm.expect(b.payload.user).to.include('the user is on the login page'); pm.expect(b.payload.user).to.not.include('public void onLoginPage'); });",
              "pm.collectionVariables.set('consent', JSON.stringify(b.consentTemplate));",
            ],
          },
        ),
        req('4.3 Plan without consent -> 403', 'POST', '/codegen/plan', {
          body: '{{dynamicBody}}',
          pre: bodyScript('plan'),
          tests: [status(403), code('LLM_CONSENT_REQUIRED')],
        }),
        req('4.4 Plan with consent -> plan + rendered files', 'POST', '/codegen/plan', {
          body: '{{dynamicBody}}',
          pre: bodyScript('plan', ["b.consent = JSON.parse(pm.variables.get('consent'));"]),
          tests: [
            status(200),
            'const b = pm.response.json();',
            "pm.test('served by mock', () => pm.expect(b.servedBy.provider).to.eql('mock'));",
            "pm.test('3 files rendered', () => pm.expect(b.result.files.length).to.eql(3));",
            "pm.test('plan returned for editing', () => pm.expect(b.plan.pageClassName).to.eql('MockPage'));",
          ],
        }),
        putSettings('4.5 Switch to mock-unknown-element', [
          "s.llm.models.mock = 'mock-unknown-element';",
        ]),
        req('4.6 Model invents an element -> 502 GEN_INVALID_OUTPUT', 'POST', '/codegen/plan', {
          body: '{{dynamicBody}}',
          pre: bodyScript('plan', [
            "b.consent = { acknowledged: true, destinations: [{ provider: 'mock', model: 'mock-unknown-element' }] };",
          ]),
          tests: [
            status(502),
            code('GEN_INVALID_OUTPUT'),
            "pm.test('names the invented ref', () => pm.expect(JSON.stringify(pm.response.json().error.details)).to.include('E99'));",
          ],
        }),
      ],
    },
    {
      name: '5. Instruction with a secret',
      item: [
        req('5.1 Secret in instruction -> 422 (nothing sent)', 'POST', '/codegen/preview', {
          body: '{{dynamicBody}}',
          pre: bodyScript('preview', [
            "const fake = ['gh', 'p_'].join('') + 'x0'.repeat(18);",
            "b.instruction = 'Log in with token ' + fake;",
          ]),
          tests: [status(422), code('SECURITY_SECRET_DETECTED')],
        }),
      ],
    },
    {
      name: '6. Restore safe settings',
      item: [
        putSettings('6.1 No provider, consent on', [
          's.llm.primaryProvider = null;',
          's.llm.secondaryProvider = null;',
          's.llm.models = { openai: null, claude: null, groq: null, mock: null };',
          's.privacy.requireConsentBeforeAiTransmission = true;',
        ]),
        req('6.2 Delete inspection', 'DELETE', '/inspections/{{inspectionId}}', {
          tests: [status(204)],
        }),
      ],
    },
  ],
};

writeFileSync(out, `${JSON.stringify(collection, null, 2)}\n`);
console.log('written', out);
