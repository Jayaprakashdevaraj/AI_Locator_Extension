import { REDACTED, REDACTED_EMAIL, REMOVED, isRedactionClean } from '../redaction/redact.js';
import { DOM_LIMITS } from '../limits.js';
import type { AttributeEvidence, LocatorCandidate, LocatorSet } from '../schemas/locators.js';
import { LocatorSetSchema } from '../schemas/locators.js';
import { assessDynamicValue } from './dynamic.js';

/**
 * Multi-snapshot evidence (architecture §7.5): compare the (redacted) attributes of two captures
 * of the same logical element. "unchanged" across two snapshots is evidence, not proof.
 */

const FINGERPRINT_IGNORED = new Set(['class', 'style']);

function isMasked(value: string): boolean {
  return value.includes(REDACTED) || value.includes(REDACTED_EMAIL) || value === REMOVED;
}

export function compareAttributes(
  previous: Readonly<Record<string, string>>,
  next: Readonly<Record<string, string>>,
): AttributeEvidence[] {
  const evidence: AttributeEvidence[] = [];
  const names = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const attribute of names) {
    if (evidence.length >= DOM_LIMITS.maxAttributes) break;
    const a = previous[attribute];
    const b = next[attribute];
    if (a === undefined) evidence.push({ attribute, observation: 'added' });
    else if (b === undefined) evidence.push({ attribute, observation: 'removed' });
    else evidence.push({ attribute, observation: a === b ? 'unchanged' : 'changed' });
  }
  return evidence;
}

/**
 * True when tag and every non-dynamic, non-masked identifying attribute are equal.
 * Used to say "likely the same element" after a reload; never treated as identity proof.
 */
export function fingerprintMatches(
  previous: { tagName: string; attributes: Readonly<Record<string, string>> },
  next: { tagName: string; attributes: Readonly<Record<string, string>> },
): boolean {
  if (previous.tagName !== next.tagName) return false;
  for (const [name, value] of Object.entries(previous.attributes)) {
    if (FINGERPRINT_IGNORED.has(name) || isMasked(value)) continue;
    if (assessDynamicValue(value).risk === 'high') continue;
    if (next.attributes[name] !== value) return false;
  }
  return true;
}

/** Defence in depth: drop anything that does not match the contract or could carry a secret. */
export function sanitizeLocatorSet(input: unknown): LocatorSet | undefined {
  const parsed = LocatorSetSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const set = parsed.data;
  const safe = (c: LocatorCandidate): boolean => isRedactionClean(c.expression);
  return {
    ...set,
    candidates: set.candidates.filter(safe),
    shadowHostChain: set.shadowHostChain.map((step) =>
      step.selector !== undefined && !isRedactionClean(step.selector)
        ? { uniqueness: 'unknown' as const, hostTagName: step.hostTagName }
        : step,
    ),
    dynamicFindings: set.dynamicFindings.map((f) =>
      isRedactionClean(f.target)
        ? f
        : { ...f, target: `${f.target.split(':', 1)[0] ?? 'value'}:(hidden)` },
    ),
  };
}
