import { randomUUID } from 'node:crypto';
import { JSDOM, VirtualConsole } from 'jsdom';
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
import { AppError } from '../errors.js';

export interface NormalizeDeps {
  now: () => Date;
  newId?: () => string;
}

/**
 * Parses untrusted HTML in an inert jsdom document and extracts normalised elements.
 * Security: scripts are NOT executed (no `runScripts`), sub-resources are NOT fetched
 * (no `resources`), and the virtual console swallows page errors so page content never reaches logs.
 */
export function normalizeHtml(
  request: NormalizeDomRequest,
  deps: NormalizeDeps,
): NormalizeDomResponse {
  const newId = deps.newId ?? randomUUID;
  const dom = new JSDOM(request.html, {
    contentType: 'text/html',
    virtualConsole: new VirtualConsole(),
  });
  try {
    const { document } = dom.window;
    const elementCount = document.getElementsByTagName('*').length;
    if (elementCount > DOM_LIMITS.maxDocumentElements) {
      throw new AppError(
        422,
        'DOM_TOO_COMPLEX',
        `Document has more than ${DOM_LIMITS.maxDocumentElements} elements; paste a smaller fragment`,
      );
    }

    const warnings: string[] = [];
    let matches: Element[];
    if (request.selector !== undefined) {
      try {
        matches = Array.from(document.querySelectorAll(request.selector));
      } catch {
        throw new AppError(400, 'DOM_INVALID_SELECTOR', 'selector is not a valid CSS selector');
      }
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
  } finally {
    dom.window.close();
  }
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
  for (const el of Array.from(document.getElementsByTagName('*'))) {
    const root = el.shadowRoot;
    if (root && isShadowRoot(root)) push(el, root.mode);
  }
  return { frames, shadowHosts };
}
