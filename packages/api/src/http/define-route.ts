import type { OpenAPIRegistry, RouteConfig, ZodMediaTypeObject } from '@asteasolutions/zod-to-openapi';
import { parseId } from '@mc/db';
import { requireMasjidMember } from '@mc/db/repos';
import { type Clock, systemClock } from '@mc/shared/clock';
import type { Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';

import { type AuthedDevice, authenticateDevice, type DeviceRouteAuth } from '../auth/device.ts';
import { type AuthedSession, authenticateRequest, type RouteAuth } from '../auth/session.ts';
import { ApiProblem } from './problem.ts';
import { defaultRouteRule, enforceRateLimits, type RateLimitRule } from './rate-limit.ts';
import { getRequestId } from './request-id.ts';
import { loggerOf } from './request-logger.ts';
import { findUnsafeKey } from './unsafe-keys.ts';
import { isMultipart, type Upload, UPLOAD_FIELD, type UploadLimits, withUpload } from './upload.ts';

const EMPTY = z.object({});
type EmptyObject = typeof EMPTY;

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type { RouteAuth };

/** Any Zod schema — classic (admin contracts) or Zod Mini (public contracts, DECISIONS #92). */
type AnySchema = z.core.$ZodType;
type Responses = Readonly<Record<number, AnySchema>>;

/** A handler result: one of the declared statuses with a body matching that status's schema. */
export type RouteResult<R extends Responses> = {
  [S in keyof R & number]: { readonly status: S; readonly body: z.core.input<R[S]> };
}[keyof R & number];

/** What a handler receives as `auth`: nothing on public routes, the device or the session (with its DB scope). */
export type AuthFor<A extends RouteAuth> = A extends 'none'
  ? undefined
  : A extends 'device'
    ? AuthedDevice
    : A extends 'device_optional'
      ? AuthedDevice | undefined
      : AuthedSession;

const isDeviceAuth = (auth: RouteAuth): auth is DeviceRouteAuth => auth === 'device' || auth === 'device_optional';

/** Redirects (stale content version → current version, 01 §5.2): the body carries the target. */
export const redirectSchema = z.object({ location: z.string() });
const isRedirect = (status: number) => status === 301 || status === 302 || status === 307 || status === 308;

export interface RouteContext<P, Q, B, R extends Responses, A extends RouteAuth = 'none'> {
  readonly auth: AuthFor<A>;
  /** The app's clock (real, or the test-hook clock in e2e). */
  readonly clock: Clock;
  readonly params: P;
  readonly query: Q;
  readonly body: B;
  /** The uploaded file — set exactly on routes declared with `upload`. */
  readonly file: Upload | undefined;
  /** Always set: the request-id middleware runs before every route (03 §0 step 1). */
  readonly requestId: string;
  readonly req: Request;
  readonly res: Response;
  /** Builds the handler result; only declared statuses, with a body matching that status's schema. */
  readonly reply: <S extends keyof R & number>(status: S, body: z.core.input<R[S]>) => RouteResult<R>;
}

export interface RouteSpec<
  P extends z.ZodObject,
  Q extends z.ZodObject,
  B extends AnySchema,
  R extends Responses,
  A extends RouteAuth = 'none',
> {
  readonly method: HttpMethod;
  /** Express-style path relative to the router, e.g. `/masjids/:id`. */
  readonly path: string;
  readonly summary: string;
  readonly tags?: readonly string[];
  readonly auth: A;
  /**
   * Masjid admins must accept the current undertaking before any write (T1.10, `UNDERTAKING_REQUIRED`). `exempt`
   * only for what must work before that: accepting it, logging out, ending sessions.
   */
  readonly undertaking?: 'exempt';
  /**
   * May a community member of the masjid use this `/masjids/:masjidId/…` route (DECISIONS #253)? Without it a member is
   * refused with 403 `FORBIDDEN` here, before the handler; the repositories and the policy layer refuse it again.
   */
  readonly members?: true;
  /**
   * Admin read-only mode (PHASE_08 T8.9): while the Super Admin has it on, masjid admins' writes answer 503
   * `READ_ONLY_MODE`. `exempt` only for keeping the account safe: signing out, ending sessions, the step-up, the alert
   * subscription and accepting the undertaking.
   */
  readonly readOnly?: 'exempt';
  /**
   * Rate-limit rules (03 §2), applied in order after auth and before validation. A route without rules gets the
   * default per-IP, per-route limit (`routeDefault`, F66) — nothing depends on the CDN alone.
   */
  readonly rateLimit?: readonly RateLimitRule[];
  /** `Cache-Control` for successful responses (01 §5.2), per status when it differs (a redirect vs the 200). Default `no-store`. */
  readonly cacheControl?: string | ((status: number) => string);
  /**
   * Success bodies are JSON unless this says otherwise: `text/csv` sends the (string) body as an attachment with this
   * file name — exports only.
   */
  readonly csvAttachment?: string;
  /** Success bodies are an HTML fragment (string) instead of JSON — the link-preview tags only (03 §3). */
  readonly htmlFragment?: true;
  /**
   * Success bodies are one file ({@link fileBodySchema}: bytes, type, file name) sent as an attachment — private
   * downloads only (the legal-order document, T8.5). `no-store` like every other response.
   */
  readonly fileAttachment?: true;
  readonly request?: { readonly params?: P; readonly query?: Q; readonly body?: B };
  /**
   * The request body is one file (`multipart/form-data`, field `file`) of at most `maxBytes`, read into memory after
   * auth and rate limits (04 §6 "Files"). Excludes `request.body`. Routes without it answer multipart with 415.
   */
  readonly upload?: UploadLimits;
  readonly responses: R;
  readonly handler: (
    context: RouteContext<z.output<P>, z.output<Q>, z.core.output<B>, R, A>,
  ) => RouteResult<R> | Promise<RouteResult<R>>;
}

/**
 * The body of a {@link RouteSpec.fileAttachment} route: the bytes, a fixed set of types, and a plain file name (no
 * quotes, slashes or non-ASCII — it goes into `Content-Disposition` as is).
 */
export const fileBodySchema = z.object({
  bytes: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
  contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  filename: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/u),
});

/** `reply(status, body)` — the result object; the mapped-type union is checked by the signature. */
const reply = <R extends Responses>(status: number, body: unknown): RouteResult<R> => {
  const result: { status: number; body: unknown } = { status, body };
  return result as RouteResult<R>; // status/body pairing is enforced by RouteContext['reply']'s signature
};

/** A route ready to be mounted: type-erased so routes with different schemas can share a list. */
export interface RouteDefinition {
  readonly method: HttpMethod;
  readonly path: string;
  /** Open to community members of the masjid (DECISIONS #253) — read by the route tests. */
  readonly members: boolean;
  readonly openapi: Omit<RouteConfig, 'path'>;
  readonly handle: RequestHandler;
}

/** `.strict()` for objects (unknown keys rejected — R11); other schemas unchanged. */
/**
 * Objects refuse unknown keys (R11): classic objects are made strict here; a Zod Mini object cannot be, so it must be
 * declared with `strictObject` — anything else is a wiring bug, refused when the route is defined.
 */
function strict(schema: AnySchema): AnySchema {
  if (schema instanceof z.ZodObject) return schema.strict();
  const def = schema._zod.def;
  const catchall = 'catchall' in def ? (def.catchall as AnySchema | undefined) : undefined; // object defs carry it
  if (def.type === 'object' && catchall?._zod.def.type !== 'never') {
    throw new Error('defineRoute: Zod Mini request objects must be z.strictObject(...)');
  }
  return schema;
}

/** OpenAPI: classic schemas as they are; Zod Mini schemas as JSON Schema (zod-to-openapi reads classic only). */
const forOpenApi = (schema: AnySchema, io: 'input' | 'output'): NonNullable<ZodMediaTypeObject['schema']> =>
  schema instanceof z.ZodType
    ? schema
    : // Zod's own OpenAPI 3.0 JSON Schema output — the generator embeds it as a plain schema object.
      (z.toJSONSchema(schema, { target: 'openapi-3.0', io, unrepresentable: 'any' }) as NonNullable<
        ZodMediaTypeObject['schema']
      >);

function assertSafe(part: string, value: unknown): void {
  const unsafe = findUnsafeKey(value);
  if (unsafe !== null) {
    throw new ApiProblem(400, 'UNSAFE_INPUT', undefined, [{ path: `${part}.${unsafe}`, code: 'unsafe_key' }]);
  }
}

/** Parses one request part; Zod issues are re-rooted at `part` (`body.locale`, `query.cursor`…). */
function parsePart(part: 'params' | 'query' | 'body', schema: AnySchema, value: unknown): unknown {
  assertSafe(part, value);
  const result = z.core.safeParse(schema, value);
  if (result.success) return result.data;
  throw new ApiProblem(
    400,
    'VALIDATION_FAILED',
    undefined,
    result.error.issues.map((issue) => ({ path: [part, ...issue.path.map(String)].join('.'), code: issue.code })),
  );
}

const isClock = (value: unknown): value is Clock =>
  typeof value === 'object' && value !== null && typeof (value as { now?: unknown }).now === 'function';
/** The app's clock (`app.locals.clock`, set by the app factory). */
const clockOf = (req: Request): Clock => {
  const value: unknown = req.app.locals['clock'];
  return isClock(value) ? value : systemClock;
};

/** Does the path name the masjid an upload is for? Every upload route for masjid admins must (checked when defined). */
const NAMES_MASJID = /\/:masjidId(?:\/|$)/;

/**
 * An upload by a session goes to `/masjids/:masjidId/…` and must be for one of the session's own masjids.
 *
 * @throws the same 404 `MASJID_NOT_FOUND` as the handler for any other id, also a malformed one.
 */
function requireOwnUploadTarget(req: Request, { scope }: AuthedSession): void {
  const id = parseId(String(req.params['masjidId']));
  if (!id) throw new ApiProblem(404, 'MASJID_NOT_FOUND');
  requireMasjidMember(scope, id);
}

/**
 * Is the session only a community member of the masjid the path names? (Any other id is the handler's to refuse.)
 */
function isMemberOnly(req: Request, authed: AuthedSession | undefined): boolean {
  if (authed?.scope.kind !== 'admin') return false;
  const id = parseId(String(req.params['masjidId']));
  return id !== undefined && authed.scope.masjids.some((masjid) => masjid.role === 'member' && masjid.id.equals(id));
}

/** `/masjids/:id` → `/masjids/{id}` for OpenAPI. */
export const toOpenApiPath = (path: string): string => path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

/**
 * Declares an HTTP route (03 header, CLAUDE.md §6). The **only** place raw Express routing is allowed
 * (lint rule `mc/no-raw-routes`). The returned definition:
 * 0. authenticates per `auth` (03 §0 step 5) → 401 `SESSION_REQUIRED` / 403 `FORBIDDEN` / 403 `STEP_UP_REQUIRED`;
 *    the handler gets the session and its DB scope as `auth`; a masjid admin's write is refused with 403
 *    `UNDERTAKING_REQUIRED` (T1.10) or 503 `READ_ONLY_MODE` (T8.9) unless the route is exempt; a community member gets
 *    403 `FORBIDDEN` on every `:masjidId` route without `members` (DECISIONS #253),
 * 1. applies the route's rate limits (or the default per-IP, per-route limit, F66) — step 6, before validation →
 *    429 `RATE_LIMITED` with `Retry-After`,
 * 2. rejects `$`/`.` keys anywhere in params/query/body (R11),
 * 3. validates params/query/body with strict Zod objects → 400 `VALIDATION_FAILED` with field paths (never the raw
 *    input),
 *    An `upload` is read only now; step 0 is then repeated, because the file may have taken two minutes to arrive,
 * 4. calls the handler and validates its body against the declared response schema — undeclared fields
 *    are stripped, so internal fields can't leak; a contract violation is a 500 (logged),
 * 5. sets `Cache-Control` (default `no-store`).
 *
 * @returns a type-erased {@link RouteDefinition} to pass to {@link mountRoutes}.
 */
export function defineRoute<
  P extends z.ZodObject = EmptyObject,
  Q extends z.ZodObject = EmptyObject,
  B extends AnySchema = z.ZodUndefined,
  R extends Responses = Responses,
  A extends RouteAuth = 'none',
>(spec: RouteSpec<P, Q, B, R, A>): RouteDefinition {
  const paramsSchema = strict(spec.request?.params ?? EMPTY);
  const querySchema = strict(spec.request?.query ?? EMPTY);
  const bodySchema = spec.request?.body ? strict(spec.request.body) : z.undefined();
  const cacheControlOf = (status: number) =>
    typeof spec.cacheControl === 'function' ? spec.cacheControl(status) : (spec.cacheControl ?? 'no-store');

  const declared = spec.rateLimit !== undefined && spec.rateLimit.length > 0;
  const rateLimit: readonly RateLimitRule[] = declared ? spec.rateLimit : [defaultRouteRule(spec.method, spec.path)];
  if (spec.upload && spec.request?.body) throw new Error('defineRoute: `upload` and `request.body` exclude each other');
  // Super Admins may write to every masjid; their routes name it `:id`.
  const ownMasjidOnly = spec.upload !== undefined && (spec.auth === 'session' || spec.auth === 'session_step_up');
  const namesMasjid = NAMES_MASJID.test(spec.path);
  if (spec.members && !namesMasjid) throw new Error('defineRoute: `members` needs a path with `:masjidId`');
  if (ownMasjidOnly && !namesMasjid) {
    throw new Error('defineRoute: an upload route for a session must name its masjid as `:masjidId`');
  }

  /** Who asks, and may they do this now (step 0)? */
  const admit = async (req: Request, clock: Clock) => {
    const device = isDeviceAuth(spec.auth) ? await authenticateDevice(req, spec.auth) : undefined;
    const authed = isDeviceAuth(spec.auth) ? undefined : await authenticateRequest(req, spec.auth, clock.now());
    if (
      authed?.session.role === 'masjid_admin' &&
      !authed.session.undertakingCurrent &&
      spec.method !== 'get' &&
      spec.undertaking !== 'exempt'
    ) {
      throw new ApiProblem(403, 'UNDERTAKING_REQUIRED');
    }
    if (
      authed?.session.role === 'masjid_admin' &&
      authed.session.readOnly &&
      spec.method !== 'get' &&
      spec.readOnly !== 'exempt'
    ) {
      throw new ApiProblem(503, 'READ_ONLY_MODE');
    }
    if (namesMasjid && spec.members !== true && isMemberOnly(req, authed)) throw new ApiProblem(403, 'FORBIDDEN');
    return { device, authed };
  };

  const handle: RequestHandler = async (req, res) => {
    const clock = clockOf(req);
    const admitted = await admit(req, clock);
    const { device, authed } = admitted;
    await enforceRateLimits(
      req,
      rateLimit,
      {
        session: authed?.session.sessionId.toHexString(),
        device: device?.deviceId,
        masjids: authed?.scope.kind === 'admin' ? authed.scope.masjids.map((m) => m.id.toHexString(true)) : undefined,
      },
      { skipWithoutLimiter: !declared },
    );
    const params = parsePart('params', paramsSchema, req.params) as z.output<P>; // parsed by P's schema
    const query = parsePart('query', querySchema, req.query) as z.output<Q>; // parsed by Q's schema
    if (!spec.upload && isMultipart(req)) throw new ApiProblem(415, 'UNSUPPORTED_MEDIA_TYPE');
    // The second argument has no default on purpose: after an upload it must be the second look at who asks, never the
    // first (DECISIONS #247).
    const run = async (file: Upload | undefined, { device, authed }: typeof admitted) => {
      // authenticateRequest returns a session exactly for the session modes, authenticateDevice a device for 'device'.
      const auth = (device ?? authed) as AuthFor<A>;
      const body = parsePart('body', bodySchema, req.body) as z.core.output<B>; // parsed by B's schema
      return spec.handler({
        auth,
        clock,
        params,
        query,
        body,
        file,
        requestId: getRequestId(res) ?? 'missing-request-id',
        req,
        res,
        reply,
      });
    };
    const receive = async (limits: UploadLimits) => {
      const checkTarget = (by: AuthedSession | undefined) => {
        if (by && ownMasjidOnly) requireOwnUploadTarget(req, by);
      };
      checkTarget(authed); // before a byte of the body is read; the handler's own checks come after it
      const use = async (file: Upload) => {
        // The rate limits have counted this request already; who asks is looked up again, as it is now.
        const now = await admit(req, clock);
        checkTarget(now.authed);
        return run(file, now);
      };
      return withUpload(req, limits, use, {
        holder: authed?.session.adminId.toHexString(),
        onHandlerStuck: () => {
          loggerOf(req).error({ route: spec.path }, 'upload: the handler does not finish; its place stays taken');
        },
      });
    };
    const result = await (spec.upload ? receive(spec.upload) : run(undefined, admitted));
    const schema = spec.responses[result.status];
    if (schema === undefined)
      throw new Error(
        `Route ${spec.method.toUpperCase()} ${spec.path} returned undeclared status ${String(result.status)}`,
      );
    // A contract violation is a server bug → plain Error (500), never a ZodError (which maps to a 400
    // that would blame the client and expose field paths).
    const parsed = z.core.safeParse(schema, result.body);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
      throw new Error(
        `Route ${spec.method.toUpperCase()} ${spec.path} response violates its ${String(result.status)} schema at: ${fields}`,
      );
    }
    const output: unknown = parsed.data;

    res.status(result.status).set('Cache-Control', cacheControlOf(result.status));
    if (result.status === 204) res.end();
    else if (isRedirect(result.status)) {
      const target = redirectSchema.parse(output);
      res.location(target.location).end();
    } else if (spec.csvAttachment !== undefined && typeof output === 'string') {
      res
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="${spec.csvAttachment}"`)
        .send(output);
    } else if (spec.htmlFragment && typeof output === 'string') {
      res.type('text/html; charset=utf-8').send(output);
    } else if (spec.fileAttachment) {
      const file = fileBodySchema.parse(output);
      res
        .type(file.contentType)
        .set('Content-Disposition', `attachment; filename="${file.filename}"`)
        .send(Buffer.from(file.bytes));
    } else res.json(output);
  };

  const openapi: Omit<RouteConfig, 'path'> = {
    method: spec.method,
    summary: spec.summary,
    ...(spec.tags ? { tags: [...spec.tags] } : {}),
    request: {
      ...(spec.request?.params ? { params: spec.request.params } : {}),
      ...(spec.request?.query ? { query: spec.request.query } : {}),
      ...(spec.request?.body
        ? {
            body: {
              required: true,
              content: { 'application/json': { schema: forOpenApi(spec.request.body, 'input') } },
            },
          }
        : {}),
      ...(spec.upload
        ? {
            body: {
              required: true,
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary' } },
                    required: [UPLOAD_FIELD],
                  },
                },
              },
            },
          }
        : {}),
    },
    responses: Object.fromEntries(
      Object.entries(spec.responses).map(([status, schema]) => [
        status,
        {
          description: `HTTP ${status}`,
          ...(status === '204' || isRedirect(Number(status))
            ? {}
            : {
                content: spec.fileAttachment
                  ? { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } }
                  : {
                      [spec.csvAttachment !== undefined
                        ? 'text/csv'
                        : spec.htmlFragment
                          ? 'text/html'
                          : 'application/json']: { schema: forOpenApi(schema, 'output') },
                    },
              }),
        },
      ]),
    ),
  };

  return { method: spec.method, path: spec.path, members: spec.members === true, openapi, handle };
}

/**
 * Mounts route definitions on a router and registers them in the OpenAPI registry under `prefix`.
 *
 * @param router - an Express router created with `{ strict: true, caseSensitive: true }`.
 * @param prefix - the router's mount path (e.g. `/api/v1`), used only for the OpenAPI document.
 */
export function mountRoutes(
  router: Router,
  prefix: string,
  routes: readonly RouteDefinition[],
  registry?: OpenAPIRegistry,
): void {
  for (const route of routes) {
    router[route.method](route.path, route.handle);
    registry?.registerPath({ ...route.openapi, path: `${prefix}${toOpenApiPath(route.path)}` });
  }
}
