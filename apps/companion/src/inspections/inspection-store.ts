import { createHash, randomUUID } from 'node:crypto';
import {
  INSPECTION_LIMITS,
  sanitizeCapturedElement,
  type AddElementsResponse,
  type CapturedElement,
  type CreateInspectionRequest,
  type Inspection,
  type InspectedElement,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';

interface Session {
  inspectionId: string;
  label?: string;
  pageOrigin?: string;
  createdAt: number;
  expiresAt: number;
  elements: InspectedElement[];
  fingerprints: Map<string, string>; // fingerprint -> elementId
}

export interface InspectionStoreOptions {
  now?: () => number;
  newId?: () => string;
  ttlMs?: number;
  maxSessions?: number;
  maxElements?: number;
}

/**
 * In-memory inspection sessions (architecture §7.2 "stable inspection-session identifier").
 * Data minimisation: nothing is persisted to disk; sessions expire after a sliding TTL and the
 * oldest session is evicted when the cap is reached.
 */
export class InspectionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly ttlMs: number;
  private readonly maxSessions: number;
  private readonly maxElements: number;

  constructor(options: InspectionStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? randomUUID;
    this.ttlMs = options.ttlMs ?? INSPECTION_LIMITS.ttlMs;
    this.maxSessions = options.maxSessions ?? INSPECTION_LIMITS.maxSessions;
    this.maxElements = options.maxElements ?? INSPECTION_LIMITS.maxElementsPerInspection;
  }

  get size(): number {
    return this.sessions.size;
  }

  create(request: CreateInspectionRequest): Inspection {
    this.sweep();
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
    const now = this.now();
    const session: Session = {
      inspectionId: this.newId(),
      ...(request.label ? { label: request.label } : {}),
      ...(request.pageOrigin ? { pageOrigin: request.pageOrigin } : {}),
      createdAt: now,
      expiresAt: now + this.ttlMs,
      elements: [],
      fingerprints: new Map(),
    };
    this.sessions.set(session.inspectionId, session);
    return this.view(session);
  }

  get(inspectionId: string): Inspection {
    return this.view(this.touch(inspectionId));
  }

  addElements(inspectionId: string, captured: readonly CapturedElement[]): AddElementsResponse {
    const session = this.touch(inspectionId);
    const added: AddElementsResponse['added'] = [];
    const duplicatesSkipped: string[] = [];

    for (const raw of captured) {
      // Defence in depth: re-redact even though the client already redacted.
      const element = sanitizeCapturedElement(raw);
      const fingerprint = fingerprintOf(element);
      if (session.fingerprints.has(fingerprint)) {
        duplicatesSkipped.push(element.captureId);
        continue;
      }
      if (session.elements.length >= this.maxElements) {
        throw new AppError(
          409,
          'INSPECT_ELEMENT_LIMIT',
          `An inspection can hold at most ${this.maxElements} elements; remove some first`,
        );
      }
      const elementId = this.newId();
      session.elements.push({ ...element, elementId });
      session.fingerprints.set(fingerprint, elementId);
      added.push({ captureId: element.captureId, elementId });
    }
    return {
      added,
      duplicatesSkipped,
      totalElements: session.elements.length,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  removeElement(inspectionId: string, elementId: string): void {
    const session = this.touch(inspectionId);
    const index = session.elements.findIndex((e) => e.elementId === elementId);
    if (index === -1) {
      throw new AppError(404, 'INSPECT_ELEMENT_NOT_FOUND', 'Element not found in this inspection');
    }
    session.elements.splice(index, 1);
    for (const [fp, id] of session.fingerprints) {
      if (id === elementId) session.fingerprints.delete(fp);
    }
  }

  delete(inspectionId: string): void {
    this.sweep();
    if (!this.sessions.delete(inspectionId)) throw notFound();
  }

  /** Removes expired sessions. Called on access and by a periodic timer. */
  sweep(): void {
    const now = this.now();
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(id);
    }
  }

  private touch(inspectionId: string): Session {
    this.sweep();
    const session = this.sessions.get(inspectionId);
    if (!session) throw notFound();
    session.expiresAt = this.now() + this.ttlMs;
    // Re-insert to keep Map order = least-recently-used first (for eviction).
    this.sessions.delete(inspectionId);
    this.sessions.set(inspectionId, session);
    return session;
  }

  private view(session: Session): Inspection {
    return {
      inspectionId: session.inspectionId,
      ...(session.label ? { label: session.label } : {}),
      ...(session.pageOrigin ? { pageOrigin: session.pageOrigin } : {}),
      createdAt: new Date(session.createdAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString(),
      elements: session.elements.map((e) => structuredClone(e)),
    };
  }
}

function notFound(): AppError {
  return new AppError(404, 'INSPECT_SESSION_NOT_FOUND', 'Inspection not found or expired');
}

/** Identity of a captured element for duplicate detection (independent of captureId/time). */
function fingerprintOf(element: CapturedElement): string {
  const identity = {
    source: element.source,
    tagName: element.tagName,
    nthOfType: element.nthOfType,
    attributes: Object.entries(element.attributes).sort(([a], [b]) => a.localeCompare(b)),
    parentPath: element.parentPath.map((p) => [p.tagName, p.nthOfType, p.attributes.id ?? '']),
    shadowPath: element.shadowPath.map((s) => [s.hostTagName, s.hostId ?? '']),
  };
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
