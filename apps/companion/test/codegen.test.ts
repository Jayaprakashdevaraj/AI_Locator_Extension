import { afterEach, describe, expect, it } from 'vitest';
import {
  AddElementsResponseSchema,
  ApiErrorResponseSchema,
  CapturedElementSchema,
  CodegenConventionsSchema,
  CodegenPlanResponseSchema,
  CodegenPlanSchema,
  CodegenResultSchema,
  DEFAULT_SETTINGS,
  InspectionSchema,
  ParsedExistingCodeSchema,
  PreviewResponseSchema,
  type CapturedElement,
  type CodegenPlan,
  type ParsedExistingCode,
} from '@ai-locator/shared';
import { AppError } from '../src/errors.js';
import { compileExpression, matchesStep } from '../src/codegen/cucumber-expression.js';
import { gherkinCell, javaComment, javaString } from '../src/codegen/escape.js';
import { parseExistingCode } from '../src/codegen/existing-parser.js';
import { renderResolution } from '../src/codegen/render.js';
import { resolvePlan, type ResolvedElement } from '../src/codegen/resolve.js';
import { SAMPLE_ELEMENTS, SAMPLE_LOCATORS, SAMPLE_PLAN } from './fixtures/codegen-sample.js';
import { authHeaders, createTestApp, type TestContext } from './helpers.js';

const NO_EXISTING: ParsedExistingCode = { steps: [], classes: [], warnings: [] };
const elements = (): ResolvedElement[] =>
  SAMPLE_ELEMENTS.map((element, i) => ({
    ref: `E${i + 1}`,
    element,
    locator: { ...SAMPLE_LOCATORS[i]! },
    shadowHosts: [],
  }));

function render(
  plan: CodegenPlan = SAMPLE_PLAN,
  opts: { conventions?: object; existing?: ParsedExistingCode; els?: ResolvedElement[] } = {},
) {
  return renderResolution(
    resolvePlan({
      plan,
      elements: opts.els ?? elements(),
      conventions: CodegenConventionsSchema.parse(opts.conventions ?? {}),
      existing: opts.existing ?? NO_EXISTING,
    }),
    ['feature', 'page-object', 'step-definitions'],
  );
}

function inconsistency(fn: () => unknown): { code: string; details: string[] } {
  try {
    fn();
  } catch (err) {
    if (err instanceof AppError) {
      return { code: err.code, details: (err.details ?? []).map((d) => `${d.path}: ${d.message}`) };
    }
    throw err;
  }
  throw new Error('expected an error');
}

const clone = (): CodegenPlan => structuredClone(SAMPLE_PLAN);

// ---- Golden files ------------------------------------------------------------------------------

describe('golden output (default conventions)', () => {
  const result = render();
  const file = (kind: string) => result.files.find((f) => f.kind === kind)?.content ?? '';

  it('matches the expected feature file', async () => {
    await expect(file('feature')).toMatchFileSnapshot('./__golden__/user-login.feature');
  });
  it('matches the expected page object', async () => {
    await expect(file('page-object')).toMatchFileSnapshot('./__golden__/LoginPage.java');
  });
  it('matches the expected step definitions', async () => {
    await expect(file('step-definitions')).toMatchFileSnapshot('./__golden__/LoginSteps.java');
  });
  it('validates against the response contract and traces every step', () => {
    expect(CodegenResultSchema.safeParse(result).success).toBe(true);
    expect(result.files.map((f) => f.path)).toEqual([
      'src/test/resources/features/user-login.feature',
      'src/test/java/com/example/pages/LoginPage.java',
      'src/test/java/com/example/steps/LoginSteps.java',
    ]);
    // 1 background (traced once) + 4 outline + 2 scenario steps
    expect(result.traceability).toHaveLength(7);
    const login = result.traceability.find((t) => t.step.includes('clicks log in'));
    expect(login).toMatchObject({
      pageMethod: 'clickLogIn',
      elementRef: 'E3',
      locator: { strategy: 'css', expression: '[data-testid="login-submit"]' },
      stepDefinition: { source: 'new', className: 'LoginSteps', methodName: 'theUserClicksLogIn' },
    });
  });
  it('keeps the assumptions and questions, and warns about unused methods', () => {
    expect(result.assumptions).toEqual(SAMPLE_PLAN.assumptions);
    expect(result.clarifications).toEqual(SAMPLE_PLAN.clarifications);
    expect(result.warnings).toContain('Page method open() is generated but no step calls it.');
  });
});

describe('conventions', () => {
  it('renders PageFactory fields and a static driver accessor', () => {
    const r = render(SAMPLE_PLAN, {
      conventions: {
        locatorStyle: 'page-factory',
        driver: {
          mode: 'static-accessor',
          accessorClass: 'com.acme.support.DriverManager',
          getter: 'driver',
        },
        pagesPackage: 'com.acme.pages',
        stepsPackage: 'com.acme.steps',
      },
    });
    const page = r.files.find((f) => f.kind === 'page-object')?.content ?? '';
    const steps = r.files.find((f) => f.kind === 'step-definitions')?.content ?? '';
    expect(page).toContain('@FindBy(id = "username")');
    expect(page).toContain('PageFactory.initElements(driver, this);');
    expect(page).not.toContain('By.id(');
    expect(steps).toContain('import com.acme.support.DriverManager;');
    expect(steps).toContain('new LoginPage(DriverManager.driver())');
    expect(steps).not.toContain('PicoContainer');
    expect(r.files[1]?.path).toBe('src/test/java/com/acme/pages/LoginPage.java');
  });

  it('reuses base page helpers found in pasted code', () => {
    const existing = parseExistingCode({
      files: [
        {
          name: 'BasePage.java',
          content:
            'package com.example.support;\npublic abstract class BasePage {\n  protected void click(By locator) {}\n  protected void type(By locator, String text) {}\n}',
        },
      ],
    });
    const r = render(SAMPLE_PLAN, {
      existing,
      conventions: {
        basePage: {
          className: 'com.example.support.BasePage',
          driverField: 'driver',
          waitField: 'wait',
        },
      },
    });
    const page = r.files.find((f) => f.kind === 'page-object')?.content ?? '';
    expect(page).toContain('public final class LoginPage extends BasePage {');
    expect(page).toContain('super(driver);');
    expect(page).toContain('type(usernameInput, username);');
    expect(page).toContain('click(logInButton);');
    expect(page).not.toContain('private final WebDriver driver;');
    expect(r.reuse.filter((x) => x.kind === 'base-helper').map((x) => x.name)).toEqual([
      'BasePage.click',
      'BasePage.type',
    ]);
  });
});

// ---- Escaping ---------------------------------------------------------------------------------

describe('escaping', () => {
  it('javaString cannot be broken out of', () => {
    expect(javaString('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(javaString('line\nbreak\r\t')).toBe('"line\\nbreak\\r\\t"');
    // A literal backslash-u sequence stays inert: an even number of backslashes precede the u.
    expect(javaString('\\u000a')).toBe('"\\\\u000a"');
    // Control characters use octal, never \\u000a (which Java would turn into a real newline).
    expect(javaString('\u0001')).toBe('"\\001"');
    expect(javaString('é😀')).toBe('"\\u00e9\\ud83d\\ude00"');
  });
  it('javaComment strips backslashes, line breaks and non-ASCII', () => {
    expect(javaComment('ok \\u000a System.exit(1);\nnext')).toBe('ok /u000a System.exit(1); next');
    expect(javaComment('x'.repeat(300))).toHaveLength(160);
  });
  it('gherkinCell escapes pipes and backslashes', () => {
    expect(gherkinCell('a|b\\c')).toBe('a\\|b\\\\c');
  });
  it('neutralises keyword-looking description lines', () => {
    const r = render({ ...clone(), featureDescription: 'Scenario: fake\n@tag\n# comment\nfine' });
    const feature = r.files[0]?.content ?? '';
    expect(feature).toContain('  - Scenario: fake\n  - @tag\n  - # comment\n  fine');
  });
  it('the plan schema rejects injection through names', () => {
    const bad = (patch: object) =>
      CodegenPlanSchema.safeParse({ ...SAMPLE_PLAN, ...patch }).success;
    expect(bad({ pageClassName: 'Login Page' })).toBe(false);
    expect(bad({ pageClassName: 'LoginPage{}' })).toBe(false);
    expect(bad({ featureName: 'Line1\nScenario: injected' })).toBe(false);
    expect(bad({ pageMethods: [{ ...SAMPLE_PLAN.pageMethods[0], name: 'class' }] })).toBe(false);
    expect(
      bad({ stepDefinitions: [{ ...SAMPLE_PLAN.stepDefinitions[0], pattern: 'a (b) c' }] }),
    ).toBe(false);
    expect(
      bad({ stepDefinitions: [{ ...SAMPLE_PLAN.stepDefinitions[0], pattern: '^regex$' }] }),
    ).toBe(false);
    expect(bad({ featureTags: ['@ok', 'no-at'] })).toBe(false);
  });
});

// ---- Consistency checks ---------------------------------------------------------------------

describe('plan consistency', () => {
  it('rejects an unknown element ref', () => {
    const p = clone();
    p.pageMethods[1]!.elementRef = 'E9';
    const e = inconsistency(() => render(p));
    expect(e.code).toBe('GEN_PLAN_INCONSISTENT');
    expect(e.details).toContain('plan.pageMethods[1].elementRef: unknown element E9');
  });
  it('rejects a step no definition matches', () => {
    const p = clone();
    p.scenarios[1]!.steps.push({
      keyword: 'Then',
      text: 'something nobody defined',
      dataTable: null,
    });
    expect(inconsistency(() => render(p)).details.join()).toContain(
      'no step definition matches "something nobody defined"',
    );
  });
  it('rejects ambiguous steps', () => {
    const p = clone();
    p.stepDefinitions.push({
      ...p.stepDefinitions[3]!,
      methodName: 'duplicateClick',
      pattern: 'the user clicks {word} in',
    });
    p.stepDefinitions.push({
      ...p.stepDefinitions[3]!,
      methodName: 'duplicateClick2',
      pattern: 'the user clicks log {word}',
    });
    expect(inconsistency(() => render(p)).details.join()).toContain('ambiguous');
  });
  it('rejects placeholders that are not Examples columns, and placeholders outside outlines', () => {
    const p = clone();
    p.scenarios[0]!.steps[0]!.text = 'the user enters username "<user>"';
    expect(inconsistency(() => render(p)).details.join()).toContain(
      '<user> is not an Examples column',
    );
    const q = clone();
    q.scenarios[1]!.steps[1]!.text = 'the error message is "<message>"';
    expect(inconsistency(() => render(q)).details.join()).toContain(
      'only allowed in a Scenario Outline',
    );
  });
  it('rejects type mismatches between steps and page methods', () => {
    const p = clone();
    p.stepDefinitions[4]!.pageMethod = 'isErrorDisplayed'; // equals needs text
    expect(inconsistency(() => render(p)).details.join()).toContain('does not return text');
    const q = clone();
    q.stepDefinitions[1]!.argIndex = null; // enterUsername needs a value
    expect(inconsistency(() => render(q)).details.join()).toContain(
      'needs a value from the pattern',
    );
  });
  it('rejects DataTable mismatches', () => {
    const p = clone();
    p.scenarios[1]!.steps[0]!.dataTable = [
      ['user', 'password'],
      ['carol', 'x'],
    ];
    expect(inconsistency(() => render(p)).details.join()).toContain('missing column "username"');
    const q = clone();
    q.scenarios[1]!.steps[0]!.dataTable = null;
    expect(inconsistency(() => render(q)).details.join()).toContain('expects a DataTable');
  });
  it('rejects duplicate page methods and mismatched Examples rows', () => {
    const p = clone();
    p.pageMethods.push({ ...p.pageMethods[1]! });
    expect(inconsistency(() => render(p)).details.join()).toContain(
      'duplicate page method "enterUsername"',
    );
    const q = clone();
    q.scenarios[0]!.examples!.rows.push(['only-one']);
    expect(inconsistency(() => render(q)).details.join()).toContain(
      'row length differs from the headers',
    );
  });
});

describe('unsupported elements', () => {
  it('refuses a non-CSS locator inside a shadow root', () => {
    const els = elements();
    els[0] = {
      ...els[0]!,
      element: { ...els[0]!.element, shadowPath: [{ hostTagName: 'x-app', mode: 'open' }] },
      shadowHosts: ['x-app'],
    };
    const e = inconsistency(() => render(SAMPLE_PLAN, { els }));
    expect(e.code).toBe('GEN_UNSUPPORTED_ELEMENT');
  });
  it('refuses an element inside an unnamed frame', () => {
    const els = elements();
    els[0] = {
      ...els[0]!,
      element: {
        ...els[0]!.element,
        framePath: [{ tagName: 'iframe', status: 'accessible', reason: 'x' }],
      },
    };
    expect(inconsistency(() => render(SAMPLE_PLAN, { els })).code).toBe('GEN_UNSUPPORTED_ELEMENT');
  });
  it('rejects a locator that is too complex', () => {
    const els = elements();
    els[0] = { ...els[0]!, locator: { strategy: 'xpath', expression: '//*[following::*]' } };
    expect(inconsistency(() => render(SAMPLE_PLAN, { els })).details.join()).toContain(
      'elements.E1.locator',
    );
  });
});

// ---- Reuse and existing code ------------------------------------------------------------------

const EXISTING_STEPS = `package com.example.steps;

import io.cucumber.java.en.Given;

public class CommonSteps {
    @Given("the user is on the login page")
    public void onLoginPage() {
        loginPage.open(baseUrl);
    }

    /* @When("this one is commented out")
    public void ignored() {} */

    @Then("^the page title is \\"([^\\"]*)\\"$")
    public void titleIs(String title) {}
}
`;

describe('existing code', () => {
  it('parses step patterns, regex steps and methods, ignoring commented-out code', () => {
    const parsed = parseExistingCode({
      files: [{ name: 'CommonSteps.java', content: EXISTING_STEPS }],
    });
    expect(ParsedExistingCodeSchema.safeParse(parsed).success).toBe(true);
    expect(parsed.steps.map((s) => [s.keyword, s.pattern, s.kind, s.methodName])).toEqual([
      ['Given', 'the user is on the login page', 'expression', 'onLoginPage'],
      ['Then', '^the page title is "([^"]*)"$', 'regex', 'titleIs'],
    ]);
    expect(parsed.classes[0]).toMatchObject({
      name: 'CommonSteps',
      packageName: 'com.example.steps',
    });
    expect(parsed.warnings.join()).toContain('only compared literally');
  });

  it('reuses an identical existing step instead of generating it', () => {
    const existing = parseExistingCode({
      files: [{ name: 'CommonSteps.java', content: EXISTING_STEPS }],
    });
    const r = render(SAMPLE_PLAN, { existing });
    const steps = r.files.find((f) => f.kind === 'step-definitions')?.content ?? '';
    expect(steps).not.toContain('the user is on the login page');
    expect(
      r.reuse.some(
        (x) => x.kind === 'step-definition' && x.name === 'the user is on the login page',
      ),
    ).toBe(true);
    const bg = r.traceability.find((t) => t.scenario === 'Background');
    expect(bg?.stepDefinition).toMatchObject({
      source: 'existing',
      className: 'CommonSteps',
      methodName: 'onLoginPage',
    });
  });

  it('reports a new step that overlaps an existing one as ambiguous', () => {
    const existing = parseExistingCode({
      files: [
        {
          name: 'X.java',
          content: 'class X {\n@When("the user clicks {word} in")\npublic void c(String w) {}\n}',
        },
      ],
    });
    expect(inconsistency(() => render(SAMPLE_PLAN, { existing })).details.join()).toContain(
      'ambiguous',
    );
  });

  it('emits only additions when the page class already exists, and reuses its methods', () => {
    const existing = parseExistingCode({
      files: [
        {
          name: 'LoginPage.java',
          content:
            'package com.example.pages;\npublic class LoginPage {\n  public void enterUsername(String username) {}\n}',
        },
      ],
    });
    const r = render(SAMPLE_PLAN, { existing });
    const page = r.files.find((f) => f.kind === 'page-object');
    expect(page?.mode).toBe('additions');
    expect(page?.content).not.toContain('public void enterUsername');
    expect(page?.content).toContain('public void enterPassword');
    expect(page?.content).not.toContain('package ');
    expect(
      r.reuse.some((x) => x.kind === 'page-method' && x.name === 'LoginPage.enterUsername'),
    ).toBe(true);
  });

  it('skips pathological lines quickly', () => {
    const started = performance.now();
    parseExistingCode({
      files: [
        {
          name: 'evil.java',
          content: `@Given("${'\\"'.repeat(5000)}")\n${'public '.repeat(20000)}`,
        },
      ],
    });
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('cucumber expressions', () => {
  it('matches parameters, outline placeholders, optional text and alternation', () => {
    const c = compileExpression('I have {int} cucumber(s) in my belly/stomach')!;
    expect(matchesStep(c, 'I have 1 cucumber in my belly')).toBe(true);
    expect(matchesStep(c, 'I have 42 cucumbers in my stomach')).toBe(true);
    expect(matchesStep(c, 'I have <count> cucumbers in my belly')).toBe(true);
    expect(matchesStep(c, 'I have many cucumbers in my belly')).toBe(false);
    const s = compileExpression('the user enters {string}')!;
    expect(matchesStep(s, 'the user enters "alice"')).toBe(true);
    expect(matchesStep(s, "the user enters 'alice'")).toBe(true);
    expect(matchesStep(s, 'the user enters "<username>"')).toBe(true);
    expect(matchesStep(s, 'the user enters alice')).toBe(false);
    expect(compileExpression('custom {color}')).toBeUndefined();
  });
});

// ---- Routes -----------------------------------------------------------------------------------

let ctx: TestContext | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});
const json = { ...authHeaders, 'content-type': 'application/json' };

async function withInspection(): Promise<{ c: TestContext; inspectionId: string; ids: string[] }> {
  ctx = await createTestApp();
  const c = ctx;
  const created = await c.app.inject({
    method: 'POST',
    url: '/api/v1/inspections',
    headers: json,
    payload: {},
  });
  const inspectionId = InspectionSchema.parse(created.json()).inspectionId;
  const captured: CapturedElement[] = SAMPLE_ELEMENTS.map((element) => {
    const copy: Partial<typeof element> = { ...element };
    delete copy.elementId;
    return CapturedElementSchema.parse({ ...copy, captureId: crypto.randomUUID() });
  });
  const added = await c.app.inject({
    method: 'POST',
    url: `/api/v1/inspections/${inspectionId}/elements`,
    headers: json,
    payload: { elements: captured },
  });
  const ids = AddElementsResponseSchema.parse(added.json()).added.map((a) => a.elementId);
  return { c, inspectionId, ids };
}

describe('codegen routes', () => {
  it('POST /codegen/render returns files without any AI call', async () => {
    const { c, inspectionId, ids } = await withInspection();
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/render',
      headers: json,
      payload: {
        inspectionId,
        elements: ids.map((elementId, i) => ({ elementId, locator: SAMPLE_LOCATORS[i] })),
        plan: SAMPLE_PLAN,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = CodegenResultSchema.parse(res.json());
    expect(body.files).toHaveLength(3);
  });

  it('POST /codegen/render explains an inconsistent plan', async () => {
    const { c, inspectionId, ids } = await withInspection();
    const p = clone();
    p.pageMethods[1]!.elementRef = 'E9';
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/render',
      headers: json,
      payload: {
        inspectionId,
        elements: ids.map((elementId, i) => ({ elementId, locator: SAMPLE_LOCATORS[i] })),
        plan: p,
      },
    });
    expect(res.statusCode).toBe(422);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe('GEN_PLAN_INCONSISTENT');
  });

  it('POST /codegen/existing/parse', async () => {
    ctx = await createTestApp();
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/existing/parse',
      headers: json,
      payload: { existing: { files: [{ name: 'CommonSteps.java', content: EXISTING_STEPS }] } },
    });
    expect(res.statusCode).toBe(200);
    expect(ParsedExistingCodeSchema.parse(res.json()).steps).toHaveLength(2);
  });

  it('preview + plan with the mock provider produce compilable-shaped files', async () => {
    const { c, inspectionId, ids } = await withInspection();
    await c.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: json,
      payload: {
        ...DEFAULT_SETTINGS,
        llm: {
          ...DEFAULT_SETTINGS.llm,
          primaryProvider: 'mock',
          models: { ...DEFAULT_SETTINGS.llm.models, mock: 'mock-ok' },
        },
      },
    });
    const request = {
      instruction: 'Click every selected element',
      inspectionId,
      elements: ids.slice(0, 3).map((elementId, i) => ({ elementId, locator: SAMPLE_LOCATORS[i] })),
      existing: { files: [{ name: 'CommonSteps.java', content: EXISTING_STEPS }] },
    };
    const preview = PreviewResponseSchema.parse(
      (
        await c.app.inject({
          method: 'POST',
          url: '/api/v1/codegen/preview',
          headers: json,
          payload: request,
        })
      ).json(),
    );
    expect(preview.payload.user).toContain('<existing_code>');
    expect(preview.payload.user).toContain('the user is on the login page');
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/plan',
      headers: json,
      payload: { ...request, consent: preview.consentTemplate },
    });
    expect(res.statusCode).toBe(200);
    const body = CodegenPlanResponseSchema.parse(res.json());
    expect(body.result.files.map((f) => f.kind)).toEqual([
      'feature',
      'page-object',
      'step-definitions',
    ]);
    expect(body.result.traceability).toHaveLength(3);
  });

  it('plan rejects an inconsistent model plan as invalid AI output', async () => {
    const { c, inspectionId, ids } = await withInspection();
    await c.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: json,
      payload: {
        ...DEFAULT_SETTINGS,
        llm: {
          ...DEFAULT_SETTINGS.llm,
          primaryProvider: 'mock',
          models: { ...DEFAULT_SETTINGS.llm.models, mock: 'mock-unknown-element' },
        },
        privacy: { ...DEFAULT_SETTINGS.privacy, requireConsentBeforeAiTransmission: false },
      },
    });
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/plan',
      headers: json,
      payload: {
        instruction: 'Click',
        inspectionId,
        elements: [{ elementId: ids[0], locator: SAMPLE_LOCATORS[0] }],
      },
    });
    expect(res.statusCode).toBe(502);
    const err = ApiErrorResponseSchema.parse(res.json()).error;
    expect(err.code).toBe('GEN_INVALID_OUTPUT');
    expect(err.details?.[0]?.message).toContain('unknown element E99');
  });

  it('rejects elements that are not in the inspection', async () => {
    const { c, inspectionId } = await withInspection();
    const res = await c.app.inject({
      method: 'POST',
      url: '/api/v1/codegen/render',
      headers: json,
      payload: {
        inspectionId,
        elements: [{ elementId: crypto.randomUUID(), locator: SAMPLE_LOCATORS[0] }],
        plan: SAMPLE_PLAN,
      },
    });
    expect(res.statusCode).toBe(404);
  });
});
