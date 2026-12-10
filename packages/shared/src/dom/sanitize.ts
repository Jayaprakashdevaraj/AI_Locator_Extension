import { DOM_LIMITS } from '../limits.js';
import {
  mergeRedactions,
  redactAttributes,
  redactOptionalText,
  toRedactions,
  type Redaction,
} from '../redaction/redact.js';
import type { CapturedElement, DomNodeSummary } from '../schemas/dom.js';

/**
 * Re-applies redaction to an element that crossed a trust boundary (e.g. from a content script
 * running inside an untrusted page). Idempotent: sanitising twice yields the same result.
 * Call only AFTER schema validation.
 */
export function sanitizeCapturedElement(element: CapturedElement): CapturedElement {
  const redactions: Redaction[] = [];

  const attrs = redactAttributes(
    element.tagName,
    Object.entries(element.attributes).map(([name, value]) => ({ name, value })),
    element.inputType,
  );
  redactions.push(...attrs.redactions);

  const text = (
    value: string | undefined,
    target: string,
    max: number = DOM_LIMITS.maxTextChars,
  ): string | undefined => {
    const result = redactOptionalText(value, max);
    if (result) redactions.push(...toRedactions(target, result.reasons));
    return result?.value;
  };

  const summary = (node: DomNodeSummary, prefix: string): DomNodeSummary => {
    const a = redactAttributes(
      node.tagName,
      Object.entries(node.attributes).map(([name, value]) => ({ name, value })),
      node.tagName === 'input' ? node.attributes.type?.toLowerCase() : undefined,
      prefix,
      DOM_LIMITS.maxSummaryAttributes,
    );
    redactions.push(...a.redactions);
    const t = text(node.text, `${prefix}text`, DOM_LIMITS.maxSummaryTextChars);
    return {
      tagName: node.tagName,
      nthOfType: node.nthOfType,
      attributes: a.attributes,
      ...(t ? { text: t } : {}),
    };
  };

  const visibleText = text(element.visibleText, 'visibleText');
  const accessibleName = text(element.accessibleName, 'accessibleName');
  const parentPath = element.parentPath.map((p, i) => summary(p, `parentPath[${i}].`));
  const siblingSummary = element.siblingSummary.map((s, i) => summary(s, `siblingSummary[${i}].`));

  const rest: CapturedElement = { ...element };
  delete rest.visibleText;
  delete rest.accessibleName;
  return {
    ...rest,
    attributes: attrs.attributes,
    ...(visibleText ? { visibleText } : {}),
    ...(accessibleName ? { accessibleName } : {}),
    parentPath,
    siblingSummary,
    redactions: mergeRedactions(element.redactions, redactions),
  };
}
