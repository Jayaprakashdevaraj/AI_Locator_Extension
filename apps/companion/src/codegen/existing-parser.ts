import {
  CODEGEN_LIMITS,
  type ExistingClass,
  type ExistingCode,
  type ExistingStep,
  type ParsedExistingCode,
} from '@ai-locator/shared';
import { isRegexPattern } from './cucumber-expression.js';

/**
 * Lightweight, line-based reader for existing Java step definitions and page classes.
 * It is not a Java parser: it recognises the conventional shapes Cucumber projects use and
 * reports what it skipped. All regexes are linear and run on lines of at most 1,000 chars, so a
 * hostile paste cannot cause catastrophic backtracking. Pasted code is never compiled or run.
 */
const PACKAGE = /^\s*package\s+([a-z][\w.]{0,200})\s*;/;
const CLASS =
  /\b(?:class|interface)\s+([A-Z]\w{0,60})(?:\s*<[^>]{0,100}>)?(?:\s+extends\s+([A-Z][\w.]{0,100}))?/;
const STEP = /@(Given|When|Then|And|But)\s*\(\s*"((?:[^"\\]|\\.){1,400})"\s*\)/;
const METHOD =
  /^\s*(public|protected)\s+(?:(?:static|final|synchronized|abstract)\s+){0,3}([A-Za-z_][\w.<>[\], ?]{0,80}?)\s+([a-z]\w{0,60})\s*\(([^)]{0,300})\)/;
const PARAM = /^(?:final\s+)?(?:@\w+\s+)?([A-Za-z_][\w.<>[\], ?]{0,80}?)\s+([A-Za-z_]\w{0,60})$/;

function unescapeJava(literal: string): string {
  return literal.replace(/\\(["\\'nrt])/g, (_m, c: string) =>
    c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c,
  );
}

/** Removes /* *\/ block comments (bounded, single pass) so commented-out steps are ignored. */
function stripBlockComments(content: string): string {
  let out = '';
  let i = 0;
  while (i < content.length) {
    const start = content.indexOf('/*', i);
    if (start === -1) {
      out += content.slice(i);
      break;
    }
    out += content.slice(i, start);
    const end = content.indexOf('*/', start + 2);
    if (end === -1) break;
    // Keep line numbers stable.
    out += content.slice(start, end + 2).replace(/[^\n]/g, ' ');
    i = end + 2;
  }
  return out;
}

export function parseExistingCode(existing: ExistingCode): ParsedExistingCode {
  const steps: ExistingStep[] = [];
  const classes: ExistingClass[] = [];
  const warnings: string[] = [];

  for (const file of existing.files) {
    const lines = stripBlockComments(file.content).split(/\r?\n/);
    let packageName: string | null = null;
    let current: ExistingClass | null = null;
    let pendingStep: Omit<ExistingStep, 'methodName'> | null = null;
    let skipped = 0;

    for (const [index, rawLine] of lines.entries()) {
      if (rawLine.length > CODEGEN_LIMITS.maxParsedLineChars) {
        skipped += 1;
        continue;
      }
      const line = rawLine.replace(/\/\/.*$/, (m) => (m.includes('"') ? m : ''));
      const pkg = PACKAGE.exec(line);
      if (pkg?.[1]) packageName = pkg[1];

      const cls = CLASS.exec(line);
      if (cls?.[1] && !/^\s*(?:\*|\/\/|import\b)/.test(line)) {
        current = {
          name: cls[1],
          packageName,
          extends: cls[2] ?? null,
          file: file.name,
          methods: [],
        };
        classes.push(current);
      }

      const step = STEP.exec(line);
      if (step?.[1] && step[2]) {
        const pattern = unescapeJava(step[2]);
        pendingStep = {
          keyword: step[1],
          pattern,
          kind: isRegexPattern(pattern) ? 'regex' : 'expression',
          className: current?.name ?? null,
          file: file.name,
          line: index + 1,
        };
        if (steps.length >= CODEGEN_LIMITS.maxExistingSteps) {
          warnings.push(
            `Only the first ${CODEGEN_LIMITS.maxExistingSteps} step definitions are used.`,
          );
          pendingStep = null;
        }
      }

      const method = METHOD.exec(line);
      if (method?.[1] && method[2] && method[3]) {
        const params = (method[4] ?? '')
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
          .map((p) => {
            const m = PARAM.exec(p);
            return m?.[1] && m[2] ? { type: m[1].trim(), name: m[2] } : { type: p, name: '' };
          });
        const isConstructor = method[2] === current?.name;
        const owner = current;
        if (owner && !isConstructor) {
          if (owner.methods.length < CODEGEN_LIMITS.maxExistingMethods) {
            owner.methods.push({
              name: method[3],
              returnType: method[2].trim(),
              parameters: params,
              visibility: method[1] as 'public' | 'protected',
            });
          }
        }
        if (pendingStep) {
          steps.push({ ...pendingStep, methodName: method[3] });
          pendingStep = null;
        }
      }
    }
    if (pendingStep) steps.push({ ...pendingStep, methodName: null });
    if (skipped > 0) warnings.push(`${file.name}: ${skipped} very long line(s) were skipped.`);
  }
  for (const step of steps) {
    if (step.kind === 'regex') {
      warnings.push(
        `${step.file}:${step.line}: regular-expression step "${step.pattern.slice(0, 60)}" is only compared literally.`,
      );
    }
  }
  return { steps, classes, warnings: [...new Set(warnings)].slice(0, 50) };
}
