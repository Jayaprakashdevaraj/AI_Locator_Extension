import { CODEGEN_LIMITS } from '@ai-locator/shared';

/**
 * A bounded subset of Cucumber Expressions, used to map Gherkin steps to step definitions and to
 * detect duplicate / ambiguous patterns. Supports: {string} {int} {float} {word} {} (anonymous),
 * optional text "(s)", alternation "a/b" and "\" escapes. Regex-style patterns (^...$) from
 * existing code are never executed (they could be catastrophic); they are only compared literally.
 *
 * Inputs are short (<= 200-300 chars) and the generated regexes contain no nested quantifiers.
 */
export type ParamType = 'string' | 'int' | 'float' | 'word' | 'anonymous';

/** Each parameter also accepts an outline placeholder such as <username>. */
const PLACEHOLDER = '<[A-Za-z][A-Za-z0-9_]{0,39}>';
const PARAM_REGEX: Record<ParamType, string> = {
  string: `(?:"[^"]*"|'[^']*'|${PLACEHOLDER})`,
  int: `(?:-?\\d{1,18}|${PLACEHOLDER})`,
  float: `(?:-?\\d{0,18}\\.?\\d{1,18}|${PLACEHOLDER})`,
  word: `(?:[^\\s]{1,100})`,
  anonymous: `(?:.{0,200}?)`,
};

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface CompiledExpression {
  regex: RegExp;
  params: ParamType[];
}

/** Returns undefined for unsupported syntax (e.g. custom parameter types). */
export function compileExpression(pattern: string): CompiledExpression | undefined {
  if (pattern.length > 300) return undefined;
  const params: ParamType[] = [];
  let out = '';
  let i = 0;
  // Text segment is built word-by-word so alternation applies to adjacent words only.
  let word = '';
  const flushWord = (): void => {
    if (word === '') return;
    // Alternation: a/b/c (unescaped slashes inside one word).
    const parts = word.split('\u0000');
    out += parts.length > 1 ? `(?:${parts.join('|')})` : (parts[0] ?? '');
    word = '';
  };
  while (i < pattern.length) {
    const ch = pattern.charAt(i);
    if (ch === '\\' && i + 1 < pattern.length) {
      word += escapeRegex(pattern.charAt(i + 1));
      i += 2;
    } else if (ch === '{') {
      const close = pattern.indexOf('}', i);
      if (close === -1) return undefined;
      const name = pattern.slice(i + 1, close);
      const type: ParamType | undefined =
        name === ''
          ? 'anonymous'
          : (['string', 'int', 'float', 'word'] as const).find((t) => t === name);
      if (!type) return undefined;
      if (params.length >= CODEGEN_LIMITS.maxPatternParameters) return undefined;
      flushWord();
      params.push(type);
      out += PARAM_REGEX[type];
      i = close + 1;
    } else if (ch === '(') {
      const close = pattern.indexOf(')', i);
      if (close === -1) return undefined;
      const optional = pattern.slice(i + 1, close);
      if (/[{}()/\\]/.test(optional)) return undefined;
      word += `(?:${escapeRegex(optional)})?`;
      i = close + 1;
    } else if (ch === '/') {
      word += '\u0000';
      i += 1;
    } else if (ch === ' ') {
      flushWord();
      out += ' ';
      i += 1;
    } else {
      word += escapeRegex(ch);
      i += 1;
    }
  }
  flushWord();
  return { regex: new RegExp(`^${out}$`), params };
}

/** Patterns that Cucumber treats as regular expressions. */
export function isRegexPattern(pattern: string): boolean {
  return pattern.startsWith('^') || pattern.endsWith('$');
}

/** Literal text of a regex pattern when it contains no regex syntax, else undefined. */
export function literalRegexText(pattern: string): string | undefined {
  const body = pattern.replace(/^\^/, '').replace(/\$$/, '');
  return /[\\.*+?()[\]{}|]/.test(body) ? undefined : body;
}

export function matchesStep(compiled: CompiledExpression, text: string): boolean {
  return text.length <= 300 && compiled.regex.test(text);
}

/** Outline placeholders used in a step, e.g. "<username>". */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/<([A-Za-z][A-Za-z0-9_]{0,39})>/g)].flatMap((m) => (m[1] ? [m[1]] : []));
}
