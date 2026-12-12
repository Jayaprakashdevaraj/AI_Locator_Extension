import { DOM_LIMITS } from '../limits.js';

/**
 * Sensitive-data redaction (architecture §7.2, §13.2).
 * Runs in the content script BEFORE data leaves the page, and again in the side panel and the
 * companion (defence in depth). All functions are pure and idempotent.
 *
 * ReDoS safety: inputs are cut to `maxRedactionInputChars` before any regex runs, and every
 * pattern is linear or has bounded quantifiers.
 */

export const REDACTED = '[REDACTED]';
export const REDACTED_EMAIL = '[REDACTED_EMAIL]';
export const REMOVED = '[REMOVED]';

export const REDACTION_REASONS = [
  'sensitive-attribute',
  'form-value',
  'secret-pattern',
  'email',
  'event-handler',
  'unsafe-url',
  'truncated',
  'attribute-limit',
  'invalid-attribute-name',
] as const;
export type RedactionReason = (typeof REDACTION_REASONS)[number];

export interface Redaction {
  target: string;
  reason: RedactionReason;
}

/** Attribute NAMES whose values are always hidden. */
const SENSITIVE_ATTRIBUTE_NAME =
  /(passw|pwd|secret|token|auth(?!or)|session|sessid|csrf|xsrf|nonce|api[-_]?key|private|credential|otp|ssn|cvv|card[-_]?num|iban)/i;

export function isSensitiveAttributeName(name: string): boolean {
  return SENSITIVE_ATTRIBUTE_NAME.test(name);
}

/** True when redaction would leave the text unchanged (no secret, e-mail or sensitive pattern). */
export function isRedactionClean(value: string): boolean {
  if (value.length > DOM_LIMITS.maxRedactionInputChars) return false;
  return redactText(value, DOM_LIMITS.maxRedactionInputChars).reasons.length === 0;
}

/** `value` is kept only for input types where it is a visible label/static option. */
const INPUT_TYPES_WITH_SAFE_VALUE = new Set([
  'submit',
  'button',
  'reset',
  'image',
  'checkbox',
  'radio',
]);

const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'data',
  'background',
  'ping',
  'cite',
  'srcdoc',
]);

const ATTRIBUTE_NAME = /^[a-z_:][a-z0-9_:.-]*$/;

const SECRET_PATTERNS: readonly RegExp[] = [
  // JWT or any eyJ-prefixed blob (also catches tokens cut by the length cap)
  /\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*){0,2}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{10,}=*/gi,
  /\b(?:sk|pk|rk)[-_](?:live[-_]|test[-_]|proj[-_]|ant[-_])?[A-Za-z0-9_-]{16,}/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\b[a-f0-9]{32,}\b/gi,
];

/** Long opaque strings (base64/base64url-like) that contain both letters and digits. */
const LONG_OPAQUE = /[A-Za-z0-9+/_-]{40,}={0,2}/g;

/** Sensitive URL query parameters: keep the name, hide the value. */
const SENSITIVE_QUERY_PARAM =
  /([?&;#][^=&#;]{0,40}?(?:token|auth(?!or)|session|sid|key|passw|secret|code|signature|sig|nonce|state|otp)[^=&#;]{0,40}=)[^&#;]*/gi;

const EMAIL =
  /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g;

const UNSAFE_URL_SCHEME = /^(?:javascript|vbscript|data):/i;

export interface RedactTextResult {
  value: string;
  reasons: RedactionReason[];
}

function truncate(value: string, maxChars: number): { value: string; truncated: boolean } {
  if (value.length <= maxChars) return { value, truncated: false };
  return { value: `${value.slice(0, Math.max(0, maxChars - 1))}…`, truncated: true };
}

/** Masks secrets, tokens and e-mail addresses, then truncates. */
export function redactText(
  raw: string,
  maxChars: number = DOM_LIMITS.maxTextChars,
): RedactTextResult {
  const reasons = new Set<RedactionReason>();
  let value = raw.slice(0, DOM_LIMITS.maxRedactionInputChars);
  if (raw.length > DOM_LIMITS.maxRedactionInputChars) reasons.add('truncated');

  value = value.replace(SENSITIVE_QUERY_PARAM, (_m, prefix: string) => {
    reasons.add('secret-pattern');
    return `${prefix}${REDACTED}`;
  });
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, () => {
      reasons.add('secret-pattern');
      return REDACTED;
    });
  }
  value = value.replace(LONG_OPAQUE, (match) => {
    if (/\d/.test(match) && /[A-Za-z]/.test(match)) {
      reasons.add('secret-pattern');
      return REDACTED;
    }
    return match;
  });
  value = value.replace(EMAIL, () => {
    reasons.add('email');
    return REDACTED_EMAIL;
  });

  const cut = truncate(value, maxChars);
  if (cut.truncated) reasons.add('truncated');
  return { value: cut.value, reasons: [...reasons] };
}

/** Whitespace-normalises then redacts. Returns undefined for empty text. */
export function redactOptionalText(
  raw: string | null | undefined,
  maxChars: number = DOM_LIMITS.maxTextChars,
): RedactTextResult | undefined {
  if (raw === null || raw === undefined) return undefined;
  const normalised = raw
    .slice(0, DOM_LIMITS.maxRedactionInputChars * 2)
    .replace(/\s+/g, ' ')
    .trim();
  if (normalised.length === 0) return undefined;
  return redactText(normalised, maxChars);
}

export function isUnsafeUrl(value: string): boolean {
  // Browsers ignore ASCII whitespace/control characters inside the scheme (e.g. "java\tscript:").
  // eslint-disable-next-line no-control-regex
  const compact = value.slice(0, 100).replace(/[\u0000- \u007f]+/g, '');
  return UNSAFE_URL_SCHEME.test(compact);
}

export interface AttributeInput {
  name: string;
  value: string;
}

export interface RedactAttributesResult {
  attributes: Record<string, string>;
  redactions: Redaction[];
}

/**
 * Redacts element attributes.
 * @param tagName lower-case tag name
 * @param inputType lower-case `type` of an <input>, if any
 * @param targetPrefix prefix for the redaction report (e.g. "parentPath[0].")
 */
export function redactAttributes(
  tagName: string,
  attributes: readonly AttributeInput[],
  inputType: string | undefined,
  targetPrefix = '',
  maxAttributes: number = DOM_LIMITS.maxAttributes,
): RedactAttributesResult {
  const result: Record<string, string> = {};
  const redactions: Redaction[] = [];
  let count = 0;

  for (const attribute of attributes) {
    const name = attribute.name.toLowerCase();
    const target = `${targetPrefix}attribute:${name.slice(0, 40)}`;
    if (name.length > DOM_LIMITS.maxAttributeNameChars || !ATTRIBUTE_NAME.test(name)) {
      redactions.push({
        target: `${targetPrefix}attribute:(invalid)`,
        reason: 'invalid-attribute-name',
      });
      continue;
    }
    if (name.startsWith('on')) {
      redactions.push({ target, reason: 'event-handler' });
      continue;
    }
    if (Object.hasOwn(result, name)) continue;
    if (count >= maxAttributes) {
      redactions.push({ target: `${targetPrefix}attributes`, reason: 'attribute-limit' });
      break;
    }
    count += 1;

    if (SENSITIVE_ATTRIBUTE_NAME.test(name)) {
      result[name] = REDACTED;
      redactions.push({ target, reason: 'sensitive-attribute' });
      continue;
    }
    if (
      name === 'value' &&
      (tagName === 'textarea' ||
        (tagName === 'input' && !INPUT_TYPES_WITH_SAFE_VALUE.has(inputType ?? 'text')))
    ) {
      result[name] = REDACTED;
      redactions.push({ target, reason: 'form-value' });
      continue;
    }
    if (URL_ATTRIBUTES.has(name) && isUnsafeUrl(attribute.value)) {
      result[name] = REMOVED;
      redactions.push({ target, reason: 'unsafe-url' });
      continue;
    }
    const redacted = redactText(attribute.value, DOM_LIMITS.maxAttributeValueChars);
    result[name] = redacted.value;
    for (const reason of redacted.reasons) redactions.push({ target, reason });
  }
  return { attributes: result, redactions };
}

export function toRedactions(target: string, reasons: readonly RedactionReason[]): Redaction[] {
  return reasons.map((reason) => ({ target, reason }));
}

/** De-duplicates and caps a redaction report. */
export function mergeRedactions(...lists: readonly (readonly Redaction[])[]): Redaction[] {
  const seen = new Set<string>();
  const merged: Redaction[] = [];
  for (const list of lists) {
    for (const r of list) {
      const key = `${r.target}|${r.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
      if (merged.length >= DOM_LIMITS.maxRedactions) return merged;
    }
  }
  return merged;
}
