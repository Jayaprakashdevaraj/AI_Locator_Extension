import {
  BOOLEAN_RESULT_ACTIONS,
  complexityProblem,
  PAGE_LEVEL_ACTIONS,
  STRING_PARAM_ACTIONS,
  STRING_RESULT_ACTIONS,
  type CodegenConventions,
  type CodegenPlan,
  type ErrorDetail,
  type GherkinStep,
  type InspectedElement,
  type LocatorInput,
  type PageMethod,
  type ParsedExistingCode,
  type ReuseEntry,
  type StepDefinition,
  type TraceEntry,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import {
  compileExpression,
  literalRegexText,
  matchesStep,
  placeholdersIn,
  type CompiledExpression,
  type ParamType,
} from './cucumber-expression.js';
import { lowerCamel } from './escape.js';

/**
 * Semantic validation and resolution of a CodegenPlan. Everything the renderer needs is decided
 * here; anything inconsistent is reported as GEN_PLAN_INCONSISTENT with precise paths, and
 * nothing is rendered from an inconsistent plan.
 */
export interface ResolvedElement {
  ref: string;
  element: InspectedElement;
  locator: LocatorInput;
  shadowHosts: string[];
}

export type ReturnKind = 'void' | 'String' | 'boolean';

export interface MethodInfo {
  name: string;
  returns: ReturnKind;
  takesString: boolean;
  source: 'new' | 'existing';
}

export interface ResolvedPageMethod {
  method: PageMethod;
  info: MethodInfo;
  element: ResolvedElement | null;
  field: string | null;
  parameterName: string | null;
}

export interface ResolvedStepDef {
  def: StepDefinition;
  compiled: CompiledExpression;
  used: boolean;
}

export interface FieldInfo {
  name: string;
  element: ResolvedElement;
  hostFields: string[];
  /** Frame names, outermost first. */
  frames: string[];
}

export interface Helpers {
  click: string | null;
  type: string | null;
}

export interface Resolution {
  plan: CodegenPlan;
  conventions: CodegenConventions;
  pageMethods: ResolvedPageMethod[];
  methodInfo: Map<string, MethodInfo>;
  stepDefs: ResolvedStepDef[];
  fields: FieldInfo[];
  helpers: Helpers;
  existingPageClass: boolean;
  existingStepsClass: boolean;
  stepsClassName: string;
  trace: TraceEntry[];
  reuse: ReuseEntry[];
  warnings: string[];
}

const RESERVED_FIELDS = new Set(['driver', 'wait', 'element', 'context', 'root']);

function returnKindOf(type: string): ReturnKind {
  if (type === 'boolean' || type === 'Boolean') return 'boolean';
  if (type === 'String') return 'String';
  return 'void';
}

function suffixFor(e: InspectedElement): string {
  const type = (e.inputType ?? e.attributes.type ?? '').toLowerCase();
  if (e.tagName === 'button' || e.role === 'button' || type === 'submit' || type === 'button') {
    return 'Button';
  }
  if (e.tagName === 'a' || e.role === 'link') return 'Link';
  if (e.role === 'alert' || e.role === 'status') return 'Message';
  if (e.tagName === 'select' || e.role === 'combobox' || e.role === 'listbox') return 'Select';
  if (type === 'checkbox' || e.role === 'checkbox') return 'Checkbox';
  if (type === 'radio' || e.role === 'radio') return 'Radio';
  if (e.tagName === 'input' || e.tagName === 'textarea' || e.role === 'textbox') return 'Input';
  return 'Element';
}

function fieldBaseName(e: InspectedElement): string {
  const sources = [
    e.accessibleName,
    e.visibleText,
    e.attributes['data-testid'],
    e.attributes['data-test'],
    e.attributes.id,
    e.attributes.name,
    e.attributes.placeholder,
  ];
  for (const s of sources) {
    if (!s || s.includes('[REDACTED')) continue;
    const name = lowerCamel(s, 3);
    if (name.length > 0) return name;
  }
  return e.tagName.replace(/[^a-z0-9]/g, '') || 'element';
}

export function resolvePlan(input: {
  plan: CodegenPlan;
  elements: ResolvedElement[];
  conventions: CodegenConventions;
  existing: ParsedExistingCode;
}): Resolution {
  const { plan, conventions, existing } = input;
  const issues: ErrorDetail[] = [];
  const issue = (path: string, message: string): void => {
    if (issues.length < 50) issues.push({ path, message });
  };
  const warnings: string[] = [];
  const reuse: ReuseEntry[] = [];
  const byRef = new Map(input.elements.map((e) => [e.ref, e]));

  // ---- Existing code --------------------------------------------------------------------
  const existingPage = existing.classes.find((c) => c.name === plan.pageClassName);
  const stepsClassName = `${plan.pageClassName.replace(/Page$/, '') || 'Generated'}Steps`;
  const existingSteps = existing.classes.some((c) => c.name === stepsClassName);

  const helpers: Helpers = { click: null, type: null };
  if (conventions.basePage) {
    const baseName = conventions.basePage.className.split('.').pop() ?? '';
    const base = existing.classes.find((c) => c.name === baseName);
    if (base) {
      const isBy = (t: string | undefined): boolean => t === 'By' || t === 'org.openqa.selenium.By';
      const click = base.methods.find(
        (m) =>
          /^(click|clickOn|clickElement)$/.test(m.name) &&
          m.parameters.length === 1 &&
          isBy(m.parameters[0]?.type),
      );
      const type = base.methods.find(
        (m) =>
          /^(type|typeText|enterText|sendKeys|fill|setText)$/.test(m.name) &&
          m.parameters.length === 2 &&
          isBy(m.parameters[0]?.type) &&
          m.parameters[1]?.type === 'String',
      );
      helpers.click = click?.name ?? null;
      helpers.type = type?.name ?? null;
      for (const h of [click, type]) {
        if (h)
          reuse.push({
            kind: 'base-helper',
            name: `${baseName}.${h.name}`,
            detail: 'Found in pasted base page; generated methods call it.',
          });
      }
    } else {
      warnings.push(
        `Base page ${baseName} was not found in the pasted code, so none of its helpers are reused.`,
      );
    }
  }

  // ---- Elements and locator fields --------------------------------------------------------
  const referenced = new Set(
    plan.pageMethods.map((m) => m.elementRef).filter((r): r is string => r !== null),
  );
  const fields: FieldInfo[] = [];
  const fieldByRef = new Map<string, FieldInfo>();
  const usedNames = new Set<string>(RESERVED_FIELDS);
  for (const ref of referenced) {
    const el = byRef.get(ref);
    if (!el) continue; // reported with the method
    const problem = complexityProblem(el.locator.strategy, el.locator.expression);
    if (problem) issue(`elements.${ref}.locator`, problem);
    const frames: string[] = [];
    for (const frame of el.element.framePath) {
      if (!frame.name) {
        throw new AppError(
          422,
          'GEN_UNSUPPORTED_ELEMENT',
          `Element ${ref} is inside a frame without a name or id; switching to it cannot be generated yet`,
          [{ path: `elements.${ref}`, message: 'unnamed frame' }],
        );
      }
      frames.push(frame.name);
    }
    const inShadow = el.element.shadowPath.length > 0;
    if (inShadow) {
      if (el.locator.strategy !== 'css') {
        throw new AppError(
          422,
          'GEN_UNSUPPORTED_ELEMENT',
          `Element ${ref} is in a shadow root: Selenium can only search shadow roots with a CSS locator`,
          [{ path: `elements.${ref}.locator.strategy`, message: el.locator.strategy }],
        );
      }
      if (el.shadowHosts.length !== el.element.shadowPath.length) {
        throw new AppError(
          422,
          'GEN_UNSUPPORTED_ELEMENT',
          `Element ${ref} needs one CSS selector per shadow host (${el.element.shadowPath.length})`,
          [{ path: `elements.${ref}.shadowHosts`, message: `got ${el.shadowHosts.length}` }],
        );
      }
    }
    let base = fieldBaseName(el.element);
    const suffix = suffixFor(el.element);
    if (!base.toLowerCase().endsWith(suffix.toLowerCase())) base += suffix;
    let name = base;
    for (let n = 2; usedNames.has(name); n++) name = `${base}${n}`;
    usedNames.add(name);
    const hostFields = el.shadowHosts.map((_h, i) => {
      let h = `${name}Host${i + 1}`;
      while (usedNames.has(h)) h += 'X';
      usedNames.add(h);
      return h;
    });
    const info: FieldInfo = { name, element: el, hostFields, frames };
    fields.push(info);
    fieldByRef.set(ref, info);
  }

  // ---- Page methods -----------------------------------------------------------------------
  const methodInfo = new Map<string, MethodInfo>();
  if (existingPage) {
    for (const m of existingPage.methods) {
      if (m.visibility !== 'public') continue;
      methodInfo.set(m.name, {
        name: m.name,
        returns: returnKindOf(m.returnType),
        takesString: m.parameters.length === 1 && m.parameters[0]?.type === 'String',
        source: 'existing',
      });
    }
  }
  const pageMethods: ResolvedPageMethod[] = [];
  const seenMethods = new Set<string>();
  plan.pageMethods.forEach((m, i) => {
    const path = `plan.pageMethods[${i}]`;
    if (seenMethods.has(m.name)) {
      issue(`${path}.name`, `duplicate page method "${m.name}"`);
      return;
    }
    seenMethods.add(m.name);
    if (methodInfo.get(m.name)?.source === 'existing') {
      reuse.push({
        kind: 'page-method',
        name: `${plan.pageClassName}.${m.name}`,
        detail: 'Already in the pasted page class; not generated again.',
      });
      return;
    }
    const pageLevel = PAGE_LEVEL_ACTIONS.has(m.action);
    let element: ResolvedElement | null = null;
    if (pageLevel && m.elementRef !== null)
      issue(`${path}.elementRef`, `"${m.action}" acts on the page, not an element`);
    if (!pageLevel) {
      if (m.elementRef === null) issue(`${path}.elementRef`, `"${m.action}" needs an element`);
      else {
        element = byRef.get(m.elementRef) ?? null;
        if (!element) issue(`${path}.elementRef`, `unknown element ${m.elementRef}`);
      }
    }
    const takesString = STRING_PARAM_ACTIONS.has(m.action);
    const parameterName = takesString
      ? (m.parameterName ?? (m.action === 'navigate' ? 'url' : 'text'))
      : null;
    const info: MethodInfo = {
      name: m.name,
      returns: STRING_RESULT_ACTIONS.has(m.action)
        ? 'String'
        : BOOLEAN_RESULT_ACTIONS.has(m.action)
          ? 'boolean'
          : 'void',
      takesString,
      source: 'new',
    };
    methodInfo.set(m.name, info);
    pageMethods.push({
      method: m,
      info,
      element,
      field: element ? (fieldByRef.get(element.ref)?.name ?? null) : null,
      parameterName,
    });
  });

  // ---- Step definitions -------------------------------------------------------------------
  const stepDefs: ResolvedStepDef[] = [];
  const seenStepMethods = new Set<string>();
  const existingExpressions = existing.steps
    .filter((s) => s.kind === 'expression')
    .map((s) => ({ step: s, compiled: compileExpression(s.pattern) }));
  const existingLiterals = existing.steps
    .filter((s) => s.kind === 'regex')
    .map((s) => ({ step: s, literal: literalRegexText(s.pattern) }));

  plan.stepDefinitions.forEach((d, i) => {
    const path = `plan.stepDefinitions[${i}]`;
    const compiled = compileExpression(d.pattern);
    if (!compiled) {
      issue(`${path}.pattern`, 'unsupported pattern');
      return;
    }
    const same = existing.steps.find((s) => s.pattern === d.pattern);
    if (same) {
      reuse.push({
        kind: 'step-definition',
        name: d.pattern,
        detail: `Identical step already exists in ${same.file}${same.methodName ? ` (${same.methodName})` : ''}; not generated again.`,
      });
      return;
    }
    if (seenStepMethods.has(d.methodName))
      issue(`${path}.methodName`, `duplicate step method "${d.methodName}"`);
    seenStepMethods.add(d.methodName);

    const paramType = (index: number | null): ParamType | undefined =>
      index === null ? undefined : compiled.params[index];
    const isText = (t: ParamType | undefined): boolean => t === 'string' || t === 'word';

    if (d.dataTable) {
      if (d.pageMethod !== null || d.assertion !== null) {
        issue(
          path,
          'a DataTable step maps columns to page methods; pageMethod and assertion must be null',
        );
      }
      d.dataTable.mappings.forEach((map, j) => {
        const target = methodInfo.get(map.pageMethod);
        if (!target)
          issue(
            `${path}.dataTable.mappings[${j}].pageMethod`,
            `unknown page method "${map.pageMethod}"`,
          );
        else if (!target.takesString)
          issue(
            `${path}.dataTable.mappings[${j}].pageMethod`,
            `"${map.pageMethod}" takes no text value`,
          );
      });
    } else if (d.pageMethod !== null) {
      const target = methodInfo.get(d.pageMethod);
      if (!target) issue(`${path}.pageMethod`, `unknown page method "${d.pageMethod}"`);
      else {
        if (target.takesString && d.argIndex === null)
          issue(`${path}.argIndex`, `"${d.pageMethod}" needs a value from the pattern`);
        if (!target.takesString && d.argIndex !== null)
          issue(`${path}.argIndex`, `"${d.pageMethod}" takes no value`);
        if (d.argIndex !== null && !isText(paramType(d.argIndex))) {
          issue(`${path}.argIndex`, 'must point at a {string} or {word} parameter');
        }
        if (d.assertion) {
          const { kind, expectedArgIndex } = d.assertion;
          if (kind === 'equals' || kind === 'contains') {
            if (target.returns !== 'String')
              issue(`${path}.assertion`, `"${d.pageMethod}" does not return text`);
            if (!isText(paramType(expectedArgIndex)))
              issue(
                `${path}.assertion.expectedArgIndex`,
                'must point at a {string} or {word} parameter',
              );
          } else {
            if (target.returns !== 'boolean')
              issue(`${path}.assertion`, `"${d.pageMethod}" does not return true/false`);
            if (expectedArgIndex !== null)
              issue(`${path}.assertion.expectedArgIndex`, 'must be null for is-true / is-false');
          }
        } else if (target.returns !== 'void') {
          warnings.push(
            `Step "${d.pattern}" calls ${d.pageMethod}() but does not check its result.`,
          );
        }
      }
    } else if (d.assertion !== null || d.argIndex !== null) {
      issue(path, 'argIndex and assertion need a pageMethod');
    }
    if (d.argIndex !== null && d.argIndex >= compiled.params.length)
      issue(`${path}.argIndex`, 'out of range');
    stepDefs.push({ def: d, compiled, used: false });
  });

  // ---- Map every Gherkin step to exactly one step definition ------------------------------
  const trace: TraceEntry[] = [];
  const traceStep = (
    scenario: string,
    step: GherkinStep,
    path: string,
    placeholders: Set<string> | null,
  ): void => {
    const used = placeholdersIn(step.text);
    if (placeholders === null && used.length > 0)
      issue(`${path}.text`, 'placeholders like <name> are only allowed in a Scenario Outline');
    if (placeholders) {
      for (const p of used)
        if (!placeholders.has(p)) issue(`${path}.text`, `<${p}> is not an Examples column`);
    }
    const matches: {
      pattern: string;
      source: 'new' | 'existing';
      className: string | null;
      methodName: string | null;
      def?: ResolvedStepDef;
    }[] = [];
    for (const sd of stepDefs) {
      if (matchesStep(sd.compiled, step.text)) {
        matches.push({
          pattern: sd.def.pattern,
          source: 'new',
          className: stepsClassName,
          methodName: sd.def.methodName,
          def: sd,
        });
      }
    }
    for (const ex of existingExpressions) {
      if (ex.compiled && matchesStep(ex.compiled, step.text)) {
        matches.push({
          pattern: ex.step.pattern,
          source: 'existing',
          className: ex.step.className,
          methodName: ex.step.methodName,
        });
      }
    }
    for (const ex of existingLiterals) {
      if (ex.literal !== undefined && ex.literal === step.text) {
        matches.push({
          pattern: ex.step.pattern,
          source: 'existing',
          className: ex.step.className,
          methodName: ex.step.methodName,
        });
      }
    }
    if (matches.length === 0) {
      issue(`${path}.text`, `no step definition matches "${step.text.slice(0, 80)}"`);
      return;
    }
    if (matches.length > 1) {
      issue(
        `${path}.text`,
        `ambiguous: "${step.text.slice(0, 60)}" matches ${matches.map((m) => `"${m.pattern}"`).join(' and ')}`,
      );
      return;
    }
    const match = matches[0];
    if (!match) return;
    if (match.def) {
      match.def.used = true;
      const wantsTable = match.def.def.dataTable !== null;
      if (wantsTable !== (step.dataTable !== null)) {
        issue(
          `${path}.dataTable`,
          wantsTable
            ? 'the step definition expects a DataTable'
            : 'the step definition takes no DataTable',
        );
      }
      if (wantsTable && step.dataTable) {
        const header = step.dataTable[0] ?? [];
        for (const m of match.def.def.dataTable?.mappings ?? []) {
          if (!header.includes(m.column))
            issue(`${path}.dataTable`, `missing column "${m.column}"`);
        }
        for (const [r, row] of step.dataTable.entries()) {
          if (row.length !== header.length)
            issue(`${path}.dataTable[${r}]`, 'row length differs from the header');
        }
      }
    } else {
      reuse.push({
        kind: 'step-definition',
        name: match.pattern,
        detail: `Step "${step.text.slice(0, 60)}" uses the existing definition${match.methodName ? ` ${match.methodName}` : ''}.`,
      });
    }
    const pageMethodName = match.def?.def.pageMethod ?? null;
    const pm = pageMethodName
      ? pageMethods.find((p) => p.method.name === pageMethodName)
      : undefined;
    const el = pm?.element ?? null;
    trace.push({
      scenario,
      step: `${step.keyword} ${step.text}`,
      stepDefinition: {
        pattern: match.pattern,
        source: match.source,
        className: match.className,
        methodName: match.methodName,
      },
      pageMethod: pageMethodName,
      elementRef: el?.ref ?? null,
      locator: el ? { strategy: el.locator.strategy, expression: el.locator.expression } : null,
    });
  };

  plan.background.forEach((s, i) => {
    traceStep('Background', s, `plan.background[${i}]`, null);
  });
  plan.scenarios.forEach((sc, i) => {
    const path = `plan.scenarios[${i}]`;
    let placeholders: Set<string> | null = null;
    if (sc.kind === 'outline') {
      if (!sc.examples) issue(`${path}.examples`, 'a Scenario Outline needs Examples');
      else {
        placeholders = new Set(sc.examples.headers);
        if (placeholders.size !== sc.examples.headers.length)
          issue(`${path}.examples.headers`, 'duplicate column');
        sc.examples.rows.forEach((row, r) => {
          if (row.length !== sc.examples?.headers.length)
            issue(`${path}.examples.rows[${r}]`, 'row length differs from the headers');
        });
      }
    } else if (sc.examples) {
      issue(`${path}.examples`, 'only a Scenario Outline has Examples');
    }
    sc.steps.forEach((s, j) => {
      traceStep(sc.name, s, `${path}.steps[${j}]`, placeholders);
    });
  });

  if (issues.length > 0) {
    throw new AppError(
      422,
      'GEN_PLAN_INCONSISTENT',
      'The plan is inconsistent; nothing was generated',
      issues,
    );
  }
  for (const sd of stepDefs) {
    if (!sd.used)
      warnings.push(
        `Step definition "${sd.def.pattern}" is not used by any step and was left out.`,
      );
  }
  const calledMethods = new Set(
    stepDefs
      .filter((s) => s.used)
      .flatMap((s) => [
        s.def.pageMethod,
        ...(s.def.dataTable?.mappings.map((m) => m.pageMethod) ?? []),
      ]),
  );
  for (const pm of pageMethods) {
    if (!calledMethods.has(pm.method.name))
      warnings.push(`Page method ${pm.method.name}() is generated but no step calls it.`);
  }

  return {
    plan,
    conventions,
    pageMethods,
    methodInfo,
    stepDefs: stepDefs.filter((s) => s.used),
    fields,
    helpers,
    existingPageClass: existingPage !== undefined,
    existingStepsClass: existingSteps,
    stepsClassName,
    trace,
    reuse: dedupeReuse(reuse),
    warnings,
  };
}

function dedupeReuse(list: ReuseEntry[]): ReuseEntry[] {
  const seen = new Set<string>();
  return list.filter((r) => {
    const key = `${r.kind}|${r.name}|${r.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
