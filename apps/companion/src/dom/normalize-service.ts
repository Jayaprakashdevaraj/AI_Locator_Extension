import { randomUUID } from 'node:crypto';
import {
  DOM_LIMITS,
  describeFrame,
  extractElement,
  isShadowRoot,
  normaliseTagName,
  redactOptionalText,
  type NormalizeDomRequest,
  type NormalizeDomResponse,
  type ShadowBoundary,
} from '@ai-locator/shared';
import { selectAll, withInertDocument } from './inert-html.js';

export interface NormalizeDeps {
  now: () => Date;
  newId?: () => string;
}

/** Parses untrusted HTML in an inert jsdom document (see withInertDocument) and extracts elements. */
export function normalizeHtml(
  request: NormalizeDomRequest,
  deps: NormalizeDeps,
): NormalizeDomResponse {
  const newId = deps.newId ?? randomUUID;
  return withInertDocument(request.html, (document, elementCount) => {
    const warnings: string[] = [];
    let matches: Element[];
    if (request.selector !== undefined) {
      matches = selectAll(document, request.selector, 'selector', elementCount);
    } else {
      const first = document.body.firstElementChild;
      matches = first ? [first] : [];
      if (first) warnings.push('No selector given: the first element in the pasted HTML was used.');
    }
    if (matches.length === 0) warnings.push('No element matched.');

    const boundaries = collectBoundaries(document);
    if (boundaries.shadowHosts.length > 0) {
      warnings.push(
        'Document contains shadow roots: CSS selectors do not pierce shadow boundaries.',
      );
    }

    const returned = matches.slice(0, DOM_LIMITS.maxMatchedElements);
    const now = deps.now();
    const elements = returned.map((el) =>
      extractElement(el, {
        source: 'manual-html',
        captureId: newId(),
        now,
        includeBoundingBox: false,
      }),
    );
    const truncated = matches.length > returned.length;
    if (truncated)
      warnings.push(`Only the first ${returned.length} of ${matches.length} matches are returned.`);

    return {
      matchCount: matches.length,
      returnedCount: elements.length,
      truncated,
      elements,
      boundaries,
      warnings: warnings.slice(0, DOM_LIMITS.maxWarnings),
    };
  });
}

function collectBoundaries(document: Document): NormalizeDomResponse['boundaries'] {
  const frames = Array.from(document.querySelectorAll('iframe, frame'))
    .slice(0, DOM_LIMITS.maxBoundaries)
    .flatMap((el) => {
      const frame = describeFrame(el);
      return frame ? [frame] : [];
    });

  const shadowHosts: ShadowBoundary[] = [];
  const push = (host: Element, mode: 'open' | 'closed'): void => {
    if (shadowHosts.length >= DOM_LIMITS.maxBoundaries) return;
    const hostId = redactOptionalText(host.getAttribute('id'))?.value;
    shadowHosts.push({ hostTagName: normaliseTagName(host), ...(hostId ? { hostId } : {}), mode });
  };
  // Declarative shadow DOM kept as <template shadowrootmode> by the parser.
  for (const template of Array.from(document.querySelectorAll('template[shadowrootmode]'))) {
    const mode = template.getAttribute('shadowrootmode') === 'closed' ? 'closed' : 'open';
    if (template.parentElement) push(template.parentElement, mode);
  }
  // Declarative shadow DOM attached by the parser (open roots are visible via .shadowRoot).
  // Static NodeList: indexing jsdom's live HTMLCollection is quadratic on large documents.
  for (const el of Array.from(document.querySelectorAll('*'))) {
    const root = el.shadowRoot;
    if (root && isShadowRoot(root)) push(el, root.mode);
  }
  return { frames, shadowHosts };
}
