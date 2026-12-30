/**
 * Compiles generated code against docs/fixtures/sample-selenium-cucumber with Maven.
 *   npm run test:java -w @ai-locator/companion
 * Needs a JDK (17+) and Maven on PATH; the first run downloads Selenium/Cucumber from Maven
 * Central. Not part of `npm run verify`. Works on a temporary copy; the fixture is not modified.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CodegenConventionsSchema, type CodegenPlan } from '@ai-locator/shared';
import { parseExistingCode } from '../../src/codegen/existing-parser.js';
import { renderResolution } from '../../src/codegen/render.js';
import { resolvePlan, type ResolvedElement } from '../../src/codegen/resolve.js';
import { el, SAMPLE_ELEMENTS, SAMPLE_LOCATORS, SAMPLE_PLAN } from '../fixtures/codegen-sample.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '../../../../docs/fixtures/sample-selenium-cucumber');
const basePageSource = readFileSync(
  join(fixture, 'src/test/java/com/example/support/BasePage.java'),
  'utf8',
);

const sampleElements: ResolvedElement[] = SAMPLE_ELEMENTS.map((element, i) => ({
  ref: `E${i + 1}`,
  element,
  locator: { ...SAMPLE_LOCATORS[i]! },
  shadowHosts: [],
}));

const shadowAndFramePlan: CodegenPlan = {
  ...SAMPLE_PLAN,
  featureName: 'Widgets in shadow DOM and frames',
  pageClassName: 'WidgetPage',
  background: [],
  scenarios: [
    {
      name: 'Use nested widgets',
      tags: [],
      kind: 'scenario',
      steps: [
        { keyword: 'When', text: 'the user types "hello" in the search box', dataTable: null },
        { keyword: 'And', text: 'the user accepts the terms', dataTable: null },
        { keyword: 'Then', text: 'the frame button is enabled', dataTable: null },
      ],
      examples: null,
    },
  ],
  pageMethods: [
    {
      name: 'search',
      action: 'type',
      elementRef: 'E1',
      parameterName: 'query',
      description: 'Shadow input',
    },
    {
      name: 'acceptTerms',
      action: 'check',
      elementRef: 'E2',
      parameterName: null,
      description: 'Checkbox in a frame',
    },
    {
      name: 'isFrameButtonEnabled',
      action: 'is-enabled',
      elementRef: 'E3',
      parameterName: null,
      description: 'Shadow inside frame',
    },
  ],
  stepDefinitions: [
    {
      keyword: 'When',
      pattern: 'the user types {string} in the search box',
      methodName: 'typesInSearch',
      pageMethod: 'search',
      argIndex: 0,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'When',
      pattern: 'the user accepts the terms',
      methodName: 'acceptsTerms',
      pageMethod: 'acceptTerms',
      argIndex: null,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'Then',
      pattern: 'the frame button is enabled',
      methodName: 'frameButtonEnabled',
      pageMethod: 'isFrameButtonEnabled',
      argIndex: null,
      assertion: { kind: 'is-true', expectedArgIndex: null },
      dataTable: null,
    },
  ],
};
const shadowFrame = {
  tagName: 'iframe' as const,
  name: 'checkout',
  status: 'accessible' as const,
  reason: 'same origin',
};
const shadowAndFrameElements: ResolvedElement[] = [
  {
    ref: 'E1',
    element: el({
      elementId: 'bbbbbbbb-0000-4000-8000-000000000001',
      accessibleName: 'Search',
      shadowPath: [
        { hostTagName: 'app-shell', mode: 'open' },
        { hostTagName: 'search-box', mode: 'open' },
      ],
    }),
    locator: { strategy: 'css', expression: 'input[name="q"]' },
    shadowHosts: ['app-shell', 'search-box'],
  },
  {
    ref: 'E2',
    element: el({
      elementId: 'bbbbbbbb-0000-4000-8000-000000000002',
      inputType: 'checkbox',
      accessibleName: 'Accept terms',
      framePath: [shadowFrame],
    }),
    locator: { strategy: 'id', expression: 'terms' },
    shadowHosts: [],
  },
  {
    ref: 'E3',
    element: el({
      elementId: 'bbbbbbbb-0000-4000-8000-000000000003',
      tagName: 'button',
      role: 'button',
      accessibleName: 'Pay',
      framePath: [shadowFrame],
      shadowPath: [{ hostTagName: 'pay-widget', mode: 'open' }],
    }),
    locator: { strategy: 'css', expression: 'button.pay' },
    shadowHosts: ['pay-widget'],
  },
];

// Hostile text everywhere a page or model value reaches generated code.
const EVIL = 'x"); System.exit(1); // \\u000a } */ \\';
const hostilePlan: CodegenPlan = {
  ...SAMPLE_PLAN,
  featureName: `Hostile ${EVIL}`,
  featureDescription: `Feature: injected\n@tag\n| table |\n# comment ${EVIL}`,
  pageMethods: SAMPLE_PLAN.pageMethods.map((m) => ({
    ...m,
    description: `${m.description} ${EVIL}`,
  })),
  scenarios: SAMPLE_PLAN.scenarios.map((sc) => ({
    ...sc,
    name: `${sc.name} ${EVIL}`,
    examples: sc.examples
      ? { ...sc.examples, rows: sc.examples.rows.map((r) => r.map((c) => `${c} ${EVIL} |`)) }
      : null,
  })),
};
const hostileElements: ResolvedElement[] = sampleElements.map((e, i) => ({
  ...e,
  element: { ...e.element, accessibleName: `${e.element.accessibleName ?? ''} ${EVIL}` },
  locator:
    i === 2 ? { strategy: 'css', expression: `[title="${EVIL.replace(/"/g, '\\"')}"]` } : e.locator,
}));

const variants: {
  id: string;
  plan: CodegenPlan;
  elements: ResolvedElement[];
  conventions: Record<string, unknown>;
  existing?: string;
}[] = [
  { id: 'v1', plan: SAMPLE_PLAN, elements: sampleElements, conventions: {} },
  {
    id: 'v2',
    plan: SAMPLE_PLAN,
    elements: sampleElements,
    conventions: {
      locatorStyle: 'page-factory',
      driver: {
        mode: 'static-accessor',
        accessorClass: 'com.example.support.DriverManager',
        getter: 'getDriver',
      },
    },
  },
  {
    id: 'v3',
    plan: SAMPLE_PLAN,
    elements: sampleElements,
    conventions: {
      basePage: {
        className: 'com.example.support.BasePage',
        driverField: 'driver',
        waitField: 'wait',
      },
    },
    existing: basePageSource,
  },
  { id: 'v4', plan: shadowAndFramePlan, elements: shadowAndFrameElements, conventions: {} },
  { id: 'v5', plan: hostilePlan, elements: hostileElements, conventions: {} },
];

const work = mkdtempSync(join(tmpdir(), 'ai-locator-java-'));
let failed = false;
try {
  cpSync(fixture, work, { recursive: true });
  for (const v of variants) {
    const conventions = CodegenConventionsSchema.parse({
      pagesPackage: `com.example.${v.id}.pages`,
      stepsPackage: `com.example.${v.id}.steps`,
      featureRoot: `src/test/resources/features/${v.id}`,
      ...v.conventions,
    });
    const existing = parseExistingCode({
      files: v.existing ? [{ name: 'BasePage.java', content: v.existing }] : [],
    });
    const result = renderResolution(
      resolvePlan({ plan: v.plan, elements: v.elements, conventions, existing }),
      ['feature', 'page-object', 'step-definitions'],
    );
    for (const file of result.files) {
      const target = join(work, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    const helpers = result.reuse.filter((r) => r.kind === 'base-helper').length;
    process.stdout.write(
      `${v.id}: ${result.files.length} files generated${helpers ? `, ${helpers} base helpers reused` : ''}\n`,
    );
  }
  const mvn = process.platform === 'win32' ? 'mvn.cmd' : 'mvn';
  process.stdout.write(`Compiling in ${work} (mvn test-compile, -Xlint:all -Werror)...\n`);
  const run = spawnSync(mvn, ['-q', '-B', 'test-compile'], {
    cwd: work,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (run.status !== 0) {
    failed = true;
    process.stdout.write(`${run.stdout}\n${run.stderr}\n`);
    process.stdout.write('COMPILE FAILED\n');
  } else {
    process.stdout.write(
      'COMPILE OK: all generated variants compile against the sample project.\n',
    );
  }
} finally {
  if (!failed && !process.env.KEEP_JAVA_OUTPUT) rmSync(work, { recursive: true, force: true });
  else process.stdout.write(`Kept ${work} for inspection.\n`);
}
process.exit(failed ? 1 : 0);
