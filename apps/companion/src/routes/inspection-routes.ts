import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  AddElementsRequestSchema,
  CreateInspectionRequestSchema,
  ElementIdParamsSchema,
  InspectionIdParamsSchema,
} from '@ai-locator/shared';
import { parseOrThrow } from '../http/validate.js';
import type { InspectionStore } from '../inspections/inspection-store.js';

export function registerInspectionRoutes(app: FastifyInstance, store: InspectionStore): void {
  const base = `${API_PREFIX}/inspections`;

  app.post(base, async (request, reply) => {
    // An empty body is allowed: treat a missing body as {}.
    const body = parseOrThrow(CreateInspectionRequestSchema, request.body ?? {});
    const inspection = store.create(body);
    request.log.info({ inspectionId: inspection.inspectionId }, 'inspection created');
    return reply.status(201).send(inspection);
  });

  app.get(`${base}/:inspectionId`, (request) => {
    const { inspectionId } = parseOrThrow(InspectionIdParamsSchema, request.params);
    return store.get(inspectionId);
  });

  app.post(`${base}/:inspectionId/elements`, (request) => {
    const { inspectionId } = parseOrThrow(InspectionIdParamsSchema, request.params);
    const body = parseOrThrow(AddElementsRequestSchema, request.body);
    const result = store.addElements(inspectionId, body.elements);
    request.log.info(
      { inspectionId, added: result.added.length, duplicates: result.duplicatesSkipped.length },
      'inspection elements added',
    );
    return result;
  });

  app.delete(`${base}/:inspectionId/elements/:elementId`, async (request, reply) => {
    const { inspectionId, elementId } = parseOrThrow(ElementIdParamsSchema, request.params);
    store.removeElement(inspectionId, elementId);
    return reply.status(204).send();
  });

  app.delete(`${base}/:inspectionId`, async (request, reply) => {
    const { inspectionId } = parseOrThrow(InspectionIdParamsSchema, request.params);
    store.delete(inspectionId);
    request.log.info({ inspectionId }, 'inspection deleted');
    return reply.status(204).send();
  });
}
