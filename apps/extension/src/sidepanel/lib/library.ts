import {
  LibraryEntrySchema,
  type LibraryEntryInput,
  type LocatorCandidate,
} from '@ai-locator/shared';
import type { SelectedItem } from '../state/useInspection';
import { apiRequest, type ApiResult } from './companion-client';

/** Fired after the library changes so an open Library tab can refresh. */
export const LIBRARY_CHANGED_EVENT = 'ai-locator:library-changed';

export function notifyLibraryChanged(): void {
  window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
}

/** Default entry name: accessible name, else tag + id. Never derived from redacted values. */
export function defaultEntryName(item: SelectedItem): string {
  const name = item.element.accessibleName ?? item.element.visibleText;
  const label = name && !name.includes('[REDACTED') ? name : item.element.tagName;
  return label.slice(0, 100);
}

export function defaultGroup(item: SelectedItem): string {
  if (item.pageOrigin) {
    try {
      return new URL(item.pageOrigin).host.slice(0, 100);
    } catch {
      // fall through
    }
  }
  return item.element.source === 'manual-html' ? 'Pasted HTML' : 'Default';
}

export function toLibraryInput(
  item: SelectedItem,
  candidate: LocatorCandidate,
  fields: { name: string; group: string; description: string },
): LibraryEntryInput {
  const checkedAt = item.revalidation?.at ?? item.locators?.generatedAt ?? new Date().toISOString();
  const description = fields.description.trim();
  return {
    name: fields.name.trim(),
    group: fields.group.trim(),
    ...(description ? { description } : {}),
    strategy: candidate.strategy,
    expression: candidate.expression,
    score: candidate.score,
    validation: {
      // A stale result is no longer evidence about the current page.
      state: item.stale ? 'not-validated' : candidate.validation,
      ...(candidate.matchCount !== undefined ? { matchCount: candidate.matchCount } : {}),
      uniqueness: candidate.uniqueness,
      intendedElement: candidate.intendedElement,
      checkedAt,
      context: item.element.source,
      ...(item.pageOrigin ? { pageOrigin: item.pageOrigin } : {}),
    },
    stability: {
      estimate: candidate.stability,
      snapshots: item.locators?.snapshots ?? 1,
      dynamicAttributeRisk: candidate.dynamicAttributeRisk,
    },
  };
}

export function saveToLibrary(input: LibraryEntryInput): Promise<ApiResult<unknown>> {
  return apiRequest('/library/locators', LibraryEntrySchema, { method: 'POST', body: input });
}
