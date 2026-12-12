import { DOM_LIMITS } from '../limits.js';
import {
  mergeRedactions,
  redactAttributes,
  redactOptionalText,
  toRedactions,
  type Redaction,
} from '../redaction/redact.js';
import type {
  BoundingBox,
  CapturedElement,
  DomNodeSummary,
  ElementSource,
  FrameBoundary,
  ShadowBoundary,
} from '../schemas/dom.js';
import { TAG_NAME_PATTERN } from '../schemas/dom.js';

/**
 * Deterministic element extraction using only standard DOM APIs, so the SAME code runs in the
 * content script (live page) and in the companion (jsdom, manual HTML).
 * No `instanceof` checks: objects may come from another realm (jsdom window, frames).
 * Form control values are never read (only attributes, which are then redacted).
 */

export interface ExtractOptions {
  source: ElementSource;
  captureId: string;
  now: Date;
  /** Live pages only; jsdom has no layout. */
  includeBoundingBox: boolean;
}

const SUMMARY_ATTRIBUTES = [
  'id',
  'name',
  'class',
  'role',
  'type',
  'data-testid',
  'data-test',
  'data-qa',
  'data-cy',
  'aria-label',
  'for',
  'placeholder',
] as const;

const NO_TEXT_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'frame',
]);
const NAME_FROM_CONTENT_ROLES = new Set([
  'button',
  'link',
  'heading',
  'menuitem',
  'option',
  'tab',
  'cell',
  'columnheader',
  'rowheader',
  'listitem',
  'treeitem',
  'checkbox',
  'radio',
  'switch',
]);
const LABELABLE = new Set(['input', 'select', 'textarea', 'meter', 'progress', 'output']);

export function normaliseTagName(el: Element): string {
  let tag = el.localName
    .toLowerCase()
    .replace(/[^a-z0-9._:-]/g, '_')
    .slice(0, 100);
  if (!TAG_NAME_PATTERN.test(tag)) tag = `x-${tag}`.slice(0, 100);
  return TAG_NAME_PATTERN.test(tag) ? tag : 'x-unknown';
}

export function nthOfType(el: Element): number {
  let index = 1;
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.localName === el.localName) index += 1;
    sibling = sibling.previousElementSibling;
  }
  return index;
}

export function isShadowRoot(node: Node): node is ShadowRoot {
  return node.nodeType === 11 && 'host' in node;
}

function getById(root: Node, id: string): Element | null {
  const container = root as Partial<Pick<Document, 'getElementById'>>;
  return typeof container.getElementById === 'function' ? container.getElementById(id) : null;
}

function inputTypeOf(el: Element, tag: string): string | undefined {
  if (tag !== 'input') return undefined;
  const type = (el.getAttribute('type') ?? 'text').trim().toLowerCase();
  return /^[a-z-]{1,30}$/.test(type) ? type : 'text';
}

export function implicitRole(el: Element, tag: string, inputType?: string): string | undefined {
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
    case 'area':
      return el.hasAttribute('href') ? 'link' : undefined;
    case 'select':
      return el.hasAttribute('multiple') || Number(el.getAttribute('size')) > 1
        ? 'listbox'
        : 'combobox';
    case 'textarea':
      return 'textbox';
    case 'img':
      return el.getAttribute('alt') === '' ? 'presentation' : 'img';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'heading';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'form':
      return 'form';
    case 'table':
      return 'table';
    case 'ul':
    case 'ol':
      return 'list';
    case 'li':
      return 'listitem';
    case 'dialog':
      return 'dialog';
    case 'option':
      return 'option';
    case 'input':
      switch (inputType) {
        case 'button':
        case 'submit':
        case 'reset':
        case 'image':
          return 'button';
        case 'checkbox':
          return 'checkbox';
        case 'radio':
          return 'radio';
        case 'range':
          return 'slider';
        case 'number':
          return 'spinbutton';
        case 'search':
          return el.hasAttribute('list') ? 'combobox' : 'searchbox';
        case 'email':
        case 'tel':
        case 'text':
        case 'url':
          return el.hasAttribute('list') ? 'combobox' : 'textbox';
        default:
          return undefined;
      }
    default:
      return undefined;
  }
}

function roleOf(el: Element, tag: string, inputType?: string): string | undefined {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (explicit && /^[a-z]{1,50}$/.test(explicit)) return explicit;
  return implicitRole(el, tag, inputType);
}

function textOf(el: Element): string | null {
  const inner = (el as Partial<HTMLElement>).innerText;
  return typeof inner === 'string' ? inner : el.textContent;
}

/**
 * Simplified accessible-name computation (subset of W3C accname: aria-labelledby, aria-label,
 * <label>, alt, value of button inputs, content, placeholder, title). An approximation used as
 * locator evidence, not an accessibility audit.
 */
function rawAccessibleName(
  el: Element,
  tag: string,
  role: string | undefined,
  inputType?: string,
): string | null {
  const root = el.getRootNode();
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .slice(0, 5)
      .map((id) => (id ? (getById(root, id)?.textContent ?? '') : ''))
      .join(' ')
      .trim();
    if (text) return text;
  }
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;

  if (
    tag === 'input' &&
    (inputType === 'submit' || inputType === 'reset' || inputType === 'button')
  ) {
    return (
      el.getAttribute('value') ??
      (inputType === 'submit' ? 'Submit' : inputType === 'reset' ? 'Reset' : null)
    );
  }
  if ((tag === 'input' && inputType === 'image') || tag === 'img' || tag === 'area') {
    const alt = el.getAttribute('alt')?.trim();
    if (alt) return alt;
  }
  if (LABELABLE.has(tag)) {
    const id = el.getAttribute('id');
    if (id && (root.nodeType === 9 || root.nodeType === 11)) {
      const labels = Array.from((root as Document | ShadowRoot).querySelectorAll('label')).slice(
        0,
        500,
      );
      const forLabel = labels.find((label) => label.getAttribute('for') === id);
      if (forLabel?.textContent.trim()) return forLabel.textContent;
    }
    const wrapping = el.closest('label');
    if (wrapping?.textContent.trim()) return wrapping.textContent;
    const placeholder = el.getAttribute('placeholder')?.trim();
    if (placeholder) return placeholder;
  }
  if (role && NAME_FROM_CONTENT_ROLES.has(role)) {
    const text = textOf(el)?.trim();
    if (text) return text;
  }
  return el.getAttribute('title');
}

function ownText(el: Element): string {
  let text = '';
  // Walk siblings directly: indexing live NodeLists is O(n) per item in jsdom (quadratic overall).
  let node = el.firstChild;
  for (let i = 0; node && i < 50; i += 1) {
    if (node.nodeType === 3) text += ` ${node.textContent ?? ''}`;
    node = node.nextSibling;
  }
  return text;
}

function summarise(
  el: Element,
  targetPrefix: string,
): { summary: DomNodeSummary; redactions: Redaction[] } {
  const tag = normaliseTagName(el);
  const picked = SUMMARY_ATTRIBUTES.flatMap((name) => {
    const value = el.getAttribute(name);
    return value === null ? [] : [{ name, value }];
  });
  const attrs = redactAttributes(
    tag,
    picked,
    inputTypeOf(el, tag),
    targetPrefix,
    DOM_LIMITS.maxSummaryAttributes,
  );
  const text = NO_TEXT_TAGS.has(tag)
    ? undefined
    : redactOptionalText(ownText(el), DOM_LIMITS.maxSummaryTextChars);
  const summary: DomNodeSummary = {
    tagName: tag,
    nthOfType: nthOfType(el),
    attributes: attrs.attributes,
    ...(text ? { text: text.value } : {}),
  };
  return {
    summary,
    redactions: mergeRedactions(
      attrs.redactions,
      text ? toRedactions(`${targetPrefix}text`, text.reasons) : [],
    ),
  };
}

function safeOrigin(src: string | null, baseUri: string): string | undefined {
  if (!src) return undefined;
  try {
    const url = new URL(src, baseUri);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function documentOrigin(el: Element): string | undefined {
  try {
    // location is null for documents without a browsing context (e.g. DOMParser, jsdom).
    const location = el.ownerDocument.location as Location | null;
    const origin = location?.origin;
    return origin && origin !== 'null' ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** Describes an <iframe>/<frame> boundary without reading cross-origin content. */
export function describeFrame(el: Element): FrameBoundary | undefined {
  const tag = normaliseTagName(el);
  if (tag !== 'iframe' && tag !== 'frame') return undefined;
  const name = redactOptionalText(
    el.getAttribute('name'),
    DOM_LIMITS.maxAttributeValueChars,
  )?.value;
  const srcOrigin = safeOrigin(el.getAttribute('src'), el.baseURI);
  const base: Pick<FrameBoundary, 'tagName' | 'name' | 'srcOrigin'> = {
    tagName: tag,
    ...(name ? { name } : {}),
    ...(srcOrigin ? { srcOrigin } : {}),
  };

  const sandbox = el.getAttribute('sandbox');
  if (sandbox !== null && !/\ballow-same-origin\b/i.test(sandbox)) {
    return {
      ...base,
      status: 'inaccessible',
      reason: 'Sandboxed frame without allow-same-origin: DOM access is blocked by the browser.',
    };
  }
  const crossOrigin = {
    ...base,
    status: 'inaccessible' as const,
    reason: 'Cross-origin frame: DOM access is blocked by the browser.',
  };
  // Origin comparison first: an unloaded cross-origin frame can expose a temporary
  // about:blank document that would otherwise look "accessible".
  const docOrigin = documentOrigin(el);
  const unknown: FrameBoundary = {
    ...base,
    status: 'unknown',
    reason: 'Frame content is not available (not loaded, or pasted HTML).',
  };
  // Without a real origin (pasted HTML / no browsing context) no same-origin policy applies,
  // so access cannot be verified: never claim it.
  if (!docOrigin) return unknown;
  if (srcOrigin && srcOrigin !== docOrigin) return crossOrigin;

  let contentDocument: Document | null = null;
  try {
    contentDocument = (el as HTMLIFrameElement).contentDocument;
  } catch {
    return crossOrigin;
  }
  const src = el.getAttribute('src')?.trim() ?? '';
  const loaded =
    contentDocument !== null &&
    contentDocument.readyState !== 'loading' &&
    // A placeholder about:blank document while a real src is pending is not "loaded".
    !(contentDocument.URL === 'about:blank' && src !== '' && !src.startsWith('about:'));
  if (loaded) {
    return {
      ...base,
      status: 'accessible',
      reason: 'Same-origin frame. Selecting elements inside frames is planned for Phase 6.',
    };
  }
  return unknown;
}

function shadowPathOf(el: Element): ShadowBoundary[] {
  const path: ShadowBoundary[] = [];
  let node: Node = el;
  while (path.length < DOM_LIMITS.maxShadowDepth) {
    const root = node.getRootNode();
    if (!isShadowRoot(root)) break;
    const hostId = redactOptionalText(
      root.host.getAttribute('id'),
      DOM_LIMITS.maxAttributeValueChars,
    )?.value;
    path.push({
      hostTagName: normaliseTagName(root.host),
      ...(hostId ? { hostId } : {}),
      mode: root.mode,
    });
    node = root.host;
  }
  return path;
}

function boundingBoxOf(el: Element): BoundingBox | undefined {
  if (typeof el.getBoundingClientRect !== 'function') return undefined;
  const r = el.getBoundingClientRect();
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) return undefined;
  if (r.x === 0 && r.y === 0 && r.width === 0 && r.height === 0) return undefined;
  const round = (n: number): number => Math.round(n * 10) / 10;
  return {
    x: round(r.x),
    y: round(r.y),
    width: round(Math.max(0, r.width)),
    height: round(Math.max(0, r.height)),
  };
}

export function extractElement(el: Element, options: ExtractOptions): CapturedElement {
  const tag = normaliseTagName(el);
  const inputType = inputTypeOf(el, tag);
  const role = roleOf(el, tag, inputType);

  const attrs = redactAttributes(
    tag,
    Array.from(el.attributes).map((a) => ({ name: a.name, value: a.value })),
    inputType,
  );
  const visibleText = NO_TEXT_TAGS.has(tag) ? undefined : redactOptionalText(textOf(el));
  const accessibleName = redactOptionalText(rawAccessibleName(el, tag, role, inputType));

  const parentPath: DomNodeSummary[] = [];
  const parentRedactions: Redaction[] = [];
  let parent = el.parentElement;
  while (parent && parentPath.length < DOM_LIMITS.maxParentDepth) {
    const { summary, redactions } = summarise(parent, `parentPath[${parentPath.length}].`);
    parentPath.push(summary);
    parentRedactions.push(...redactions);
    parent = parent.parentElement;
  }

  const siblingSummary: DomNodeSummary[] = [];
  const siblingRedactions: Redaction[] = [];
  // Walk siblings directly and stop early: Array.from(parent.children) is quadratic in jsdom.
  let sibling = el.parentElement?.firstElementChild ?? null;
  while (sibling && siblingSummary.length < DOM_LIMITS.maxSiblings) {
    if (sibling !== el) {
      const { summary, redactions } = summarise(
        sibling,
        `siblingSummary[${siblingSummary.length}].`,
      );
      siblingSummary.push(summary);
      siblingRedactions.push(...redactions);
    }
    sibling = sibling.nextElementSibling;
  }

  const shadowPath = shadowPathOf(el);
  const frameBoundary = describeFrame(el);
  const hostsOpenShadowRoot = el.shadowRoot !== null;

  const warnings: string[] = [];
  if (inputType === 'password') warnings.push('Password field: its value is never captured.');
  if (shadowPath.length > 0) {
    warnings.push(
      `Element is inside ${shadowPath.length} open shadow root(s); locators must traverse the shadow boundary.`,
    );
  }
  if (hostsOpenShadowRoot) warnings.push('Element hosts an open shadow root.');
  if (tag.includes('-') && !hostsOpenShadowRoot) {
    warnings.push(
      'Custom element without an open shadow root: it may use a closed shadow root, which cannot be inspected.',
    );
  }
  if (frameBoundary && frameBoundary.status !== 'accessible') warnings.push(frameBoundary.reason);
  if (options.source === 'manual-html') {
    warnings.push('Captured from pasted HTML: not verified against a live page.');
  }

  const boundingBox = options.includeBoundingBox ? boundingBoxOf(el) : undefined;

  return {
    captureId: options.captureId,
    source: options.source,
    tagName: tag,
    nthOfType: nthOfType(el),
    attributes: attrs.attributes,
    ...(visibleText ? { visibleText: visibleText.value } : {}),
    ...(accessibleName ? { accessibleName: accessibleName.value } : {}),
    ...(role ? { role } : {}),
    ...(inputType ? { inputType } : {}),
    parentPath,
    siblingSummary,
    framePath: [],
    shadowPath,
    ...(frameBoundary ? { frameBoundary } : {}),
    hostsOpenShadowRoot,
    ...(boundingBox ? { boundingBox } : {}),
    warnings: warnings.slice(0, DOM_LIMITS.maxWarnings),
    redactions: mergeRedactions(
      attrs.redactions,
      visibleText ? toRedactions('visibleText', visibleText.reasons) : [],
      accessibleName ? toRedactions('accessibleName', accessibleName.reasons) : [],
      parentRedactions,
      siblingRedactions,
    ),
    capturedAt: options.now.toISOString(),
  };
}
