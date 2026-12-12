import type { Level } from '../schemas/locators.js';

/**
 * Dynamic-attribute analyser (architecture §7.5). Heuristics only: a "low" risk means no known
 * generated pattern was found, NOT that the value is proven stable.
 */

export interface DynamicAssessment {
  risk: Level;
  reason: string;
}

interface Rule {
  pattern: RegExp;
  risk: Level;
  reason: string;
}

// All patterns are anchored or have bounded quantifiers (input is also length-capped).
const RULES: readonly Rule[] = [
  {
    pattern: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    risk: 'high',
    reason: 'contains a UUID',
  },
  {
    pattern:
      /(?:^|[-_])(?::r[0-9a-z]{1,8}:|\u00abr[0-9a-z]{1,8}\u00bb|_r_[0-9a-z]{1,8}_|:R[0-9a-zA-Z]{1,12}:)/,
    risk: 'high',
    reason: 'React useId() value (changes between renders/builds)',
  },
  { pattern: /^ember\d+$/, risk: 'high', reason: 'Ember generated id' },
  {
    pattern: /^(?:ng-tns-c\d+-\d+|_ng(?:content|host)-[a-z0-9-]{1,20})$/,
    risk: 'high',
    reason: 'Angular generated attribute/class',
  },
  {
    pattern: /^(?:mat|cdk)-[a-z-]{1,30}-\d+$/,
    risk: 'high',
    reason: 'Angular Material generated id',
  },
  { pattern: /^mui-\d+$/, risk: 'high', reason: 'MUI generated id' },
  { pattern: /^react-select-\d+-/, risk: 'high', reason: 'react-select generated id' },
  { pattern: /^headlessui-[a-z-]{1,40}-/, risk: 'high', reason: 'Headless UI generated id' },
  { pattern: /^radix-/, risk: 'high', reason: 'Radix UI generated id' },
  {
    pattern: /^(?:ext-(?:gen|comp|element)-?\d+|gen\d+)$/,
    risk: 'high',
    reason: 'ExtJS-style generated id',
  },
  {
    pattern: /^css-[a-z0-9]{4,10}(?:-[A-Za-z0-9]{1,40})?$/,
    risk: 'high',
    reason: 'Emotion CSS-in-JS hashed class',
  },
  { pattern: /^sc-[A-Za-z]{4,12}$/, risk: 'high', reason: 'styled-components hashed class' },
  {
    pattern:
      /^(?:jss\d+|makeStyles-[A-Za-z]{1,40}-\d{1,6}|[A-Z][A-Za-z]{1,40}-[a-z][A-Za-z]{0,40}-\d{1,6})$/,
    risk: 'high',
    reason: 'JSS / makeStyles generated class',
  },
  {
    pattern: /__[A-Za-z0-9_-]{5,10}$/,
    risk: 'high',
    reason: 'CSS-modules style hashed suffix',
  },
  { pattern: /\d{9,}/, risk: 'high', reason: 'contains a long number (timestamp or sequence)' },
];

/** A run of 8+ hex characters that mixes digits and letters, e.g. "a3f9c2e1". */
function containsHexHash(value: string): boolean {
  for (const run of value.match(/[0-9a-f]{8,}/gi) ?? []) {
    if (/\d/.test(run) && /[a-f]/i.test(run)) return true;
  }
  return false;
}

function looksRandom(value: string): boolean {
  // Mixed letters/digits with frequent letter<->digit transitions, e.g. "x7Kp2Qz9".
  if (value.length < 6 || !/^[A-Za-z0-9]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, '').length;
  if (digits < 2 || digits === value.length) return false;
  let transitions = 0;
  for (let i = 1; i < value.length; i += 1) {
    const a = /\d/.test(value.charAt(i - 1));
    const b = /\d/.test(value.charAt(i));
    if (a !== b) transitions += 1;
  }
  return transitions >= 3;
}

/** Assesses whether an id / class / attribute value looks generated. */
export function assessDynamicValue(raw: string): DynamicAssessment {
  const value = raw.slice(0, 200);
  for (const rule of RULES) {
    if (rule.pattern.test(value)) return { risk: rule.risk, reason: rule.reason };
  }
  if (containsHexHash(value)) return { risk: 'high', reason: 'contains a hex hash' };
  if (looksRandom(value)) {
    return { risk: 'high', reason: 'random-looking mix of letters and digits' };
  }
  if (/^\d+$/.test(value)) return { risk: 'medium', reason: 'purely numeric value' };
  if (/\d{4,}/.test(value)) return { risk: 'medium', reason: 'contains a multi-digit number' };
  if (/[-_:]?\d{1,3}$/.test(value) && /[A-Za-z]/.test(value)) {
    return { risk: 'medium', reason: 'ends with a number (may be an index or record id)' };
  }
  return { risk: 'low', reason: 'no known generated pattern (single snapshot: not proven stable)' };
}

/** Layout/utility classes (Tailwind/Bootstrap-like) and state classes are poor locator anchors. */
const UTILITY_CLASS =
  /^(?:-?[mp][trblxyse]?-|[wh]-|min-|max-|gap-|space-|text-|bg-|border|rounded|shadow|flex|grid|col-|row-|items-|justify-|self-|place-|order-|z-|top-|left-|right-|bottom-|inset-|font-|leading-|tracking-|opacity-|overflow|cursor-|select-|transition|duration-|ease-|transform|translate-|scale-|rotate-|d-|align-|float-|position-|visible|invisible|clearfix|container(?:-fluid)?$|row$|hidden$|block$|inline|absolute$|relative$|fixed$|sticky$|static$|sr-only$)/;
const STATE_CLASS =
  /^(?:is-|has-)|^(?:active|selected|disabled|focus|focused|hover|open|opened|closed|show|shown|visible|collapsed|expanded|checked|current|loading|error|invalid|valid|ng-(?:touched|untouched|dirty|pristine|valid|invalid))$/;

export type ClassVerdict = { usable: true } | { usable: false; reason: string };

export function assessClassName(name: string): ClassVerdict {
  if (!/^-?[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name)) {
    return { usable: false, reason: 'contains characters typical of utility frameworks' };
  }
  if (STATE_CLASS.test(name)) return { usable: false, reason: 'state class (changes at runtime)' };
  if (UTILITY_CLASS.test(name)) return { usable: false, reason: 'layout/utility class' };
  return { usable: true };
}
