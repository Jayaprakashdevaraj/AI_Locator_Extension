/**
 * Pure area-selection logic (no DOM access) so it can be unit-tested.
 */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface AreaCandidate<T> {
  item: T;
  interactive: boolean;
  /** True when another candidate is nested inside this one. */
  containsOtherCandidate: boolean;
}

export function normaliseRect(x0: number, y0: number, x1: number, y1: number): Rect {
  return {
    left: Math.min(x0, x1),
    top: Math.min(y0, y1),
    right: Math.max(x0, x1),
    bottom: Math.max(y0, y1),
  };
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.left >= outer.left &&
    inner.top >= outer.top &&
    inner.right <= outer.right &&
    inner.bottom <= outer.bottom
  );
}

/**
 * Chooses which fully-contained elements an area selection captures:
 * interactive elements (buttons, inputs, links…) when any exist, otherwise the innermost
 * (leaf) elements. Results keep document order and are capped at `max`.
 */
export function chooseAreaElements<T>(candidates: readonly AreaCandidate<T>[], max: number): T[] {
  const interactive = candidates.filter((c) => c.interactive);
  const chosen =
    interactive.length > 0 ? interactive : candidates.filter((c) => !c.containsOtherCandidate);
  return chosen.slice(0, max).map((c) => c.item);
}
