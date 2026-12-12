import { JSDOM, VirtualConsole } from 'jsdom';
import { DOM_LIMITS, LOCATOR_LIMITS } from '@ai-locator/shared';
import { AppError } from '../errors.js';

/**
 * Parses untrusted HTML into an INERT jsdom document and runs `fn` on it.
 * Security: scripts are NOT executed (no `runScripts`), sub-resources are NOT fetched
 * (no `resources`), the virtual console swallows page errors so page content never reaches logs,
 * documents above the element limit are rejected, and the window is always closed.
 */
export function withInertDocument<T>(
  html: string,
  fn: (document: Document, elementCount: number) => T,
): T {
  const dom = new JSDOM(html, {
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
    return fn(document, elementCount);
  } finally {
    dom.window.close();
  }
}

const SLOW_SELECTOR = /:(?:nth-|has\()/i;

/**
 * querySelectorAll that maps selector syntax errors to 400 DOM_INVALID_SELECTOR.
 * On large documents, :nth-* / :has() selectors are refused (422): jsdom matches them in
 * super-linear time, which would block the companion for seconds or minutes.
 */
export function selectAll(
  document: Document,
  selector: string,
  field = 'selector',
  elementCount = 0,
): Element[] {
  if (elementCount > LOCATOR_LIMITS.maxSlowQueryDocumentElements && SLOW_SELECTOR.test(selector)) {
    throw new AppError(
      422,
      'DOM_TOO_COMPLEX',
      `${field} uses :nth-* or :has(), which is too slow on documents above ${LOCATOR_LIMITS.maxSlowQueryDocumentElements} elements; use an id, attribute or class selector`,
    );
  }
  try {
    return Array.from(document.querySelectorAll(selector));
  } catch {
    throw new AppError(400, 'DOM_INVALID_SELECTOR', `${field} is not a valid CSS selector`);
  }
}
