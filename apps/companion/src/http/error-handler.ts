import type { FastifyError, FastifyInstance } from 'fastify';
import type { ApiErrorResponse, ErrorCode } from '@ai-locator/shared';
import { AppError } from '../errors.js';

function toAppError(error: FastifyError | AppError): AppError {
  if (error instanceof AppError) return error;

  switch (error.code) {
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return new AppError(413, 'VALIDATION_PAYLOAD_TOO_LARGE', 'Request body exceeds the limit');
    case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
      return new AppError(
        415,
        'VALIDATION_UNSUPPORTED_MEDIA_TYPE',
        'Content-Type must be application/json',
      );
    default:
      break;
  }
  if (error.statusCode === 429) {
    return new AppError(429, 'SECURITY_RATE_LIMITED', 'Too many requests, retry later');
  }
  if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
    // e.g. malformed JSON, empty JSON body. Do not echo parser internals.
    return new AppError(400, 'VALIDATION_INVALID_REQUEST', 'Malformed request');
  }
  return new AppError(500, 'SYSTEM_INTERNAL_ERROR', 'Internal server error');
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError | AppError>((error, request, reply) => {
    const appError = toAppError(error);
    if (appError.statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled error');
    } else {
      request.log.info(
        { code: appError.code, statusCode: appError.statusCode },
        'request rejected',
      );
    }
    const body: ApiErrorResponse = {
      error: {
        code: appError.code,
        message: appError.message,
        requestId: request.id,
        ...(appError.details ? { details: appError.details } : {}),
      },
    };
    if (appError.headers) void reply.headers(appError.headers);
    return reply.status(appError.statusCode).send(body);
  });

  app.setNotFoundHandler((request, reply) => {
    const code: ErrorCode = 'SYSTEM_NOT_FOUND';
    const body: ApiErrorResponse = {
      error: { code, message: 'Route not found', requestId: request.id },
    };
    return reply.status(404).send(body);
  });
}
