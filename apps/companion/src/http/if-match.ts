import type { FastifyReply } from 'fastify';
import { AppError } from '../errors.js';

const IF_MATCH = /^"(\d{1,15})"$/;

/** Parses `If-Match: "<revision>"`. Returns undefined when the header is absent. */
export function parseIfMatch(header: string | undefined): number | undefined {
  if (header === undefined) return undefined;
  const match = IF_MATCH.exec(header.trim());
  if (!match?.[1]) {
    throw new AppError(
      400,
      'VALIDATION_INVALID_REQUEST',
      'If-Match must be a quoted revision number, e.g. "3"',
    );
  }
  return Number(match[1]);
}

/** Like parseIfMatch, but the header is mandatory (428 Precondition Required). */
export function requireIfMatch(header: string | undefined): number {
  const revision = parseIfMatch(header);
  if (revision === undefined) {
    throw new AppError(
      428,
      'VALIDATION_PRECONDITION_REQUIRED',
      'If-Match header with the current revision is required, e.g. If-Match: "3"',
    );
  }
  return revision;
}

export function setEtag(reply: FastifyReply, revision: number): void {
  void reply.header('etag', `"${revision}"`);
}
