import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  LIBRARY_LIMITS,
  LibraryEntryInputSchema,
  LibraryIdParamsSchema,
  LibraryImportRequestSchema,
  LibraryListQuerySchema,
  type LibraryEntry,
  type LibraryExport,
  type LibraryImportResponse,
  type LibraryListResponse,
} from '@ai-locator/shared';
import { parseIfMatch, requireIfMatch, setEtag } from '../http/if-match.js';
import { parseOrThrow } from '../http/validate.js';
import type { LibraryService } from '../library/library-service.js';

export function registerLibraryRoutes(app: FastifyInstance, library: LibraryService): void {
  const base = `${API_PREFIX}/library`;
  const item = `${base}/locators/:id`;

  app.get(`${base}/locators`, async (request): Promise<LibraryListResponse> => {
    const query = parseOrThrow(LibraryListQuerySchema, request.query);
    return library.list(query);
  });

  app.post(`${base}/locators`, async (request, reply): Promise<LibraryEntry> => {
    const body = parseOrThrow(LibraryEntryInputSchema, request.body);
    const entry = await library.create(body);
    request.log.info({ entryId: entry.id }, 'library entry created');
    setEtag(reply, entry.revision);
    void reply.header('location', `${base}/locators/${entry.id}`);
    return reply.status(201).send(entry);
  });

  app.get(item, async (request, reply): Promise<LibraryEntry> => {
    const { id } = parseOrThrow(LibraryIdParamsSchema, request.params);
    const entry = await library.get(id);
    setEtag(reply, entry.revision);
    return entry;
  });

  app.put(item, async (request, reply): Promise<LibraryEntry> => {
    const { id } = parseOrThrow(LibraryIdParamsSchema, request.params);
    const expectedRevision = requireIfMatch(request.headers['if-match']);
    const body = parseOrThrow(LibraryEntryInputSchema, request.body);
    const entry = await library.update(id, body, expectedRevision);
    request.log.info({ entryId: id, revision: entry.revision }, 'library entry updated');
    setEtag(reply, entry.revision);
    return entry;
  });

  app.delete(item, async (request, reply) => {
    const { id } = parseOrThrow(LibraryIdParamsSchema, request.params);
    await library.delete(id, parseIfMatch(request.headers['if-match']));
    request.log.info({ entryId: id }, 'library entry deleted');
    return reply.status(204).send();
  });

  app.get(`${base}/export`, async (_request, reply): Promise<LibraryExport> => {
    const data = await library.exportAll();
    void reply.header(
      'content-disposition',
      `attachment; filename="locator-library-${data.exportedAt.slice(0, 10)}.json"`,
    );
    return data;
  });

  app.post(
    `${base}/import`,
    { bodyLimit: LIBRARY_LIMITS.importBodyBytes },
    async (request): Promise<LibraryImportResponse> => {
      const body = parseOrThrow(LibraryImportRequestSchema, request.body);
      const result = await library.import(body);
      request.log.info(
        { imported: result.imported, duplicatesSkipped: result.duplicatesSkipped },
        'library imported',
      );
      return result;
    },
  );
}
