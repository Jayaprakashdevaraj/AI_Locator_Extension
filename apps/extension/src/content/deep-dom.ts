import { DOM_LIMITS } from '@ai-locator/shared';
import { chooseAreaElements, rectContains, type AreaCandidate, type Rect } from './area-selection';

const INTERACTIVE_TAGS = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'option',
]);
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'option',
  'textbox',
  'combobox',
  'searchbox',
  'slider',
  'spinbutton',
]);

/**
 * elementFromPoint that descends into OPEN shadow roots. Closed roots are opaque by design
 * (architecture non-goal: never bypass closed Shadow DOM).
 */
export function deepElementFromPoint(x: number, y: number, ignore: Element): Element | null {
  let el = document.elementFromPoint(x, y);
  let depth = 0;
  while (el?.shadowRoot && depth < DOM_LIMITS.maxShadowDepth) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
    depth += 1;
  }
  return el === ignore ? null : el;
}

export function isInteractive(el: Element): boolean {
  const tag = el.localName;
  if (INTERACTIVE_TAGS.has(tag)) {
    if (tag === 'a') return el.hasAttribute('href');
    if (tag === 'input') return el.getAttribute('type')?.toLowerCase() !== 'hidden';
    return true;
  }
  const role = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (role && INTERACTIVE_ROLES.has(role)) return true;
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && Number(tabindex) >= 0) return true;
  return el.getAttribute('contenteditable') === 'true';
}

/** Depth-first walk of the light DOM and open shadow roots, bounded by `maxNodes`. */
function* walkDeep(
  root: Document | ShadowRoot,
  ignore: Element,
  maxNodes: number,
): Generator<Element> {
  let visited = 0;
  const stack: (Document | ShadowRoot)[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    for (const el of Array.from(current.querySelectorAll('*'))) {
      if (visited >= maxNodes) return;
      visited += 1;
      if (el === ignore) continue;
      yield el;
      if (el.shadowRoot) stack.push(el.shadowRoot);
    }
  }
}

function toRect(r: DOMRect): Rect {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/** Elements fully inside the selection rectangle (viewport coordinates). */
export function elementsInArea(area: Rect, ignore: Element): Element[] {
  const inside: Element[] = [];
  for (const el of walkDeep(document, ignore, DOM_LIMITS.maxAreaScanNodes)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (rectContains(area, toRect(r))) inside.push(el);
    if (inside.length >= 500) break;
  }
  const candidates: AreaCandidate<Element>[] = inside.map((el) => ({
    item: el,
    interactive: isInteractive(el),
    containsOtherCandidate: inside.some((other) => other !== el && el.contains(other)),
  }));
  return chooseAreaElements(candidates, DOM_LIMITS.maxAreaElements);
}

export function describeForLabel(el: Element): string {
  let label = el.localName;
  const id = el.getAttribute('id');
  if (id) label += `#${id.slice(0, 40)}`;
  const firstClass = el.getAttribute('class')?.trim().split(/\s+/)[0];
  if (firstClass) label += `.${firstClass.slice(0, 40)}`;
  const notes: string[] = [];
  if (el.localName === 'iframe' || el.localName === 'frame') notes.push('frame boundary');
  if (el.shadowRoot) notes.push('open shadow host');
  else if (el.localName.includes('-')) notes.push('may use closed shadow root');
  if (el.getRootNode() instanceof ShadowRoot) notes.push('inside shadow DOM');
  return notes.length > 0 ? `${label}  ·  ${notes.join(' · ')}` : label;
}
