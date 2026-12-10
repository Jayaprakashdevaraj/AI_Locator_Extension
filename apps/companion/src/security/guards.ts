import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Route is reachable without a bearer token (still subject to host/origin guards). */
    public?: boolean;
  }
}

export interface GuardOptions {
  port: number;
  allowedOrigins: readonly string[];
  verifyToken: (candidate: string) => boolean;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{1,256})$/;

export function registerSecurityGuards(app: FastifyInstance, options: GuardOptions): void {
  const allowedHosts = new Set([`127.0.0.1:${options.port}`, `localhost:${options.port}`]);
  const allowedOrigins = new Set(options.allowedOrigins);

  // 1) Host allow-list: defeats DNS-rebinding attacks from malicious websites.
  // 2) Origin allow-list: browsers attach Origin to cross-site requests; only our extension may call.
  app.addHook('onRequest', (request, _reply, done) => {
    done(checkHostAndOrigin(request, allowedHosts, allowedOrigins));
  });

  // 3) Bearer token. Runs in preParsing: after rate-limiting (onRequest) and BEFORE the body is
  //    parsed, so unauthenticated callers cannot make the server parse payloads.
  app.addHook('preParsing', (request, _reply, payload, done) => {
    const error = checkBearer(request, options.verifyToken);
    if (error) {
      done(error);
      return;
    }
    done(null, payload);
  });
}

function checkHostAndOrigin(
  request: FastifyRequest,
  allowedHosts: ReadonlySet<string>,
  allowedOrigins: ReadonlySet<string>,
): AppError | undefined {
  const host = request.headers.host?.toLowerCase();
  if (!host || !allowedHosts.has(host)) {
    return new AppError(403, 'SECURITY_FORBIDDEN_HOST', 'Host header is not allowed');
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !allowedOrigins.has(origin)) {
    return new AppError(403, 'SECURITY_FORBIDDEN_ORIGIN', 'Origin is not allowed');
  }
  return undefined;
}

function checkBearer(
  request: FastifyRequest,
  verifyToken: (candidate: string) => boolean,
): AppError | undefined {
  if (request.method === 'OPTIONS') return undefined;
  if (request.routeOptions.config.public === true) return undefined;
  const match = BEARER.exec(request.headers.authorization ?? '');
  if (!match?.[1] || !verifyToken(match[1])) {
    return new AppError(401, 'SECURITY_UNAUTHORIZED', 'Missing or invalid bearer token');
  }
  return undefined;
}
