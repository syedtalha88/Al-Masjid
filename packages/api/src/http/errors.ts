import { StateError } from '@mc/db';
import { API_ERRORS, type ApiErrorCode } from '@mc/shared/errors';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';

import { ApiProblem, problemBody, sendProblem } from './problem.ts';
import { getRequestId } from './request-id.ts';

/**
 * What the log keeps of an unexpected error. A MongoDB server error (it carries `errInfo`) is cut to its name, code
 * and code name: a document-validation failure's details hold the rejected values — a contact's number, a private
 * dua name — which must never reach the logs (DECISIONS #135). Everything else is logged as it is.
 */
export function loggableError(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('errInfo' in error)) return error;
  const field = (key: string): unknown => Reflect.get(error, key);
  return { name: field('name'), code: field('code'), codeName: field('codeName') };
}

/**
 * State-function refusals (`StateError` from `@mc/db`) that are answers for the client, mapped to API codes. Anything
 * else a state function throws (an internal invariant such as AUDIT_META or COUNTER_REGRESSION handled by its route)
 * stays a 500, so internal codes never leak.
 */
const STATE_CODES: Readonly<Record<string, ApiErrorCode>> = {
  FORBIDDEN: 'FORBIDDEN',
  CANNOT_LOCK_SELF: 'FORBIDDEN', // the app never offers it
  STEP_UP_REQUIRED: 'STEP_UP_REQUIRED',
  MASJID_NOT_FOUND: 'MASJID_NOT_FOUND',
  ADMIN_NOT_FOUND: 'ADMIN_NOT_FOUND',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  ACTIVATION_REQUIREMENTS: 'ACTIVATION_REQUIREMENTS',
  ADMIN_LIMIT_REACHED: 'ADMIN_LIMIT_REACHED',
  FOLLOW_LIMIT_REACHED: 'FOLLOW_LIMIT_REACHED',
  ALREADY_MEMBER: 'ALREADY_MEMBER',
  NOT_MEMBER: 'NOT_MEMBER',
  INVITE_INVALID: 'INVITE_INVALID',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  LAST_SIGN_IN_METHOD: 'LAST_SIGN_IN_METHOD',
  REGISTRATION_OPEN: 'REGISTRATION_OPEN',
  REGISTRATIONS_FULL: 'REGISTRATIONS_FULL',
  REGISTRATION_NOT_FOUND: 'REGISTRATION_NOT_FOUND',
  NOTHING_TO_UPDATE: 'NOTHING_TO_UPDATE',
  INVALID_CURSOR: 'INVALID_CURSOR',
  UNDERTAKING_VERSION_MISMATCH: 'UNDERTAKING_VERSION_MISMATCH',
  ITEM_NOT_FOUND: 'ITEM_NOT_FOUND',
  TARGET_NOT_FOUND: 'REPORT_TARGET_NOT_FOUND',
  REPORT_NOT_FOUND: 'REPORT_NOT_FOUND',
  GRIEVANCE_NOT_FOUND: 'GRIEVANCE_NOT_FOUND',
  LEGAL_ORDER_NOT_FOUND: 'LEGAL_ORDER_NOT_FOUND',
  LEGAL_TARGET_NOT_FOUND: 'LEGAL_TARGET_NOT_FOUND',
  LEGAL_ORDER_LOG_FULL: 'LEGAL_ORDER_LOG_FULL',
  ITEM_ALREADY_REMOVED: 'ITEM_ALREADY_REMOVED',
  LIBRARY_ENTRY_NOT_FOUND: 'LIBRARY_ENTRY_NOT_FOUND',
  LIBRARY_DUPLICATE: 'LIBRARY_DUPLICATE',
  LIBRARY_BATCH_NOT_FOUND: 'LIBRARY_ENTRY_NOT_FOUND',
  LIBRARY_FIELD_NOT_FOR_KIND: 'VALIDATION_FAILED',
  TEMPLATE_NOT_FOUND: 'TEMPLATE_NOT_FOUND',
  TEMPLATE_EXISTS: 'TEMPLATE_EXISTS',
  TEMPLATE_REVIEW_REQUIRED: 'TEMPLATE_REVIEW_REQUIRED',
  PRECONDITION_FAILED: 'PRECONDITION_FAILED',
  TIMINGS_INVALID: 'TIMINGS_INVALID',
  NOTIFY_QUOTA_EXCEEDED: 'NOTIFY_QUOTA_EXCEEDED',
  ACTIVATION_TIMINGS_REQUIRED: 'ACTIVATION_TIMINGS_REQUIRED',
  SPECIAL_DATE_NOT_FOUND: 'SPECIAL_DATE_NOT_FOUND',
  SPECIAL_DATE_INVALID: 'SPECIAL_DATE_INVALID',
  RAMADAN_INVALID: 'RAMADAN_INVALID',
  IMAGE_INVALID: 'IMAGE_INVALID',
  IMAGE_CONTAINS_QR: 'IMAGE_CONTAINS_QR',
  ANNOUNCEMENT_INVALID: 'ANNOUNCEMENT_INVALID',
  DUA_INVALID: 'DUA_INVALID',
  EDIT_WINDOW_CLOSED: 'EDIT_WINDOW_CLOSED',
  ITEM_NOT_EDITABLE: 'ITEM_NOT_EDITABLE',
  PROFILE_INVALID: 'PROFILE_INVALID',
  ADHKAR_INVALID: 'ADHKAR_INVALID',
  RUQYAH_INVALID: 'RUQYAH_INVALID',
  RUQYAH_NOT_FOUND: 'RUQYAH_NOT_FOUND',
  RUQYAH_LIMIT_REACHED: 'RUQYAH_LIMIT_REACHED',
  RUQYAH_ORDER_INVALID: 'RUQYAH_ORDER_INVALID',
  CONTACT_INVALID: 'CONTACT_INVALID',
  CONTACT_NOT_FOUND: 'CONTACT_NOT_FOUND',
  CONTACT_LIMIT_REACHED: 'CONTACT_LIMIT_REACHED',
  PUSH_ENDPOINT_IN_USE: 'PUSH_ENDPOINT_IN_USE',
  VOICE_INVALID: 'VOICE_INVALID',
  AUDIO_INVALID: 'AUDIO_INVALID',
  AUDIO_TOO_LONG: 'AUDIO_TOO_LONG',
  PAYMENT_INVALID: 'PAYMENT_INVALID',
  PAYMENT_UNCHANGED: 'PAYMENT_UNCHANGED',
  PAYMENT_OWNER_ONLY: 'PAYMENT_OWNER_ONLY',
  PAYMENT_REQUEST_OPEN: 'PAYMENT_REQUEST_OPEN',
  PAYMENT_NOTICE_UNAVAILABLE: 'PAYMENT_NOTICE_UNAVAILABLE',
  PAYMENT_DETAILS_IN_TEXT: 'PAYMENT_DETAILS_IN_TEXT',
  PAYMENT_NOT_FOUND: 'PAYMENT_NOT_FOUND',
  PAYMENT_NOT_PENDING: 'PAYMENT_NOT_PENDING',
  PAYMENT_REQUESTER_REMOVED: 'PAYMENT_REQUESTER_REMOVED',
  PAYMENT_NOT_OPEN: 'PAYMENT_NOT_OPEN',
  PAYMENT_NOT_LIVE: 'PAYMENT_NOT_LIVE',
  PAYMENT_NOT_STOPPED: 'PAYMENT_NOT_STOPPED',
  VIDEO_INVALID: 'VIDEO_INVALID',
  ITEM_LOCKED: 'ITEM_LOCKED',
  CAMPAIGN_INVALID: 'CAMPAIGN_INVALID',
  CAMPAIGN_NO_PAYMENT: 'CAMPAIGN_NO_PAYMENT',
  CAMPAIGN_LIMIT_REACHED: 'CAMPAIGN_LIMIT_REACHED',
  CAMPAIGN_NOT_FOUND: 'CAMPAIGN_NOT_FOUND',
  CAMPAIGN_NOT_ACTIVE: 'CAMPAIGN_NOT_ACTIVE',
  CAMPAIGN_CLOSED: 'CAMPAIGN_CLOSED',
  CAMPAIGN_TARGET_LOWER: 'CAMPAIGN_TARGET_LOWER',
  CHANDA_INVALID: 'CHANDA_INVALID',
  CHANDA_HIDDEN: 'CHANDA_HIDDEN',
  CHANDA_UNDER_REVIEW: 'CHANDA_UNDER_REVIEW',
  BENEFICIARY_INVALID: 'BENEFICIARY_INVALID',
  BENEFICIARY_NOT_FOUND: 'BENEFICIARY_NOT_FOUND',
  BENEFICIARY_LIMIT_REACHED: 'BENEFICIARY_LIMIT_REACHED',
  BENEFICIARY_UPI_STOPPED: 'BENEFICIARY_UPI_STOPPED',
  BENEFICIARY_NOT_LISTED: 'BENEFICIARY_NOT_LISTED',
  BENEFICIARY_UPI_NOT_STOPPED: 'BENEFICIARY_UPI_NOT_STOPPED',
  BENEFICIARY_UPI_CHANGED: 'BENEFICIARY_UPI_CHANGED',
  // The authenticated device was deleted meanwhile (Clear all data on another tab): the app registers again.
  DEVICE_NOT_FOUND: 'DEVICE_AUTH_REQUIRED',
};

/** The API problem for a client-facing state refusal, or `undefined` for internal ones. */
export function stateProblem(error: StateError): ApiProblem | undefined {
  const code = STATE_CODES[error.code];
  return code ? new ApiProblem(API_ERRORS[code], code) : undefined;
}

/** Middleware 9 (03 §0): unknown API route → problem+json 404 (uniform, reveals nothing). */
export function notFound(): RequestHandler {
  return (_req, res) => {
    sendProblem(res, problemBody(404, 'NOT_FOUND', { requestId: getRequestId(res) }));
  };
}

interface BodyParserError {
  readonly type: string;
  readonly status: number;
}

function isBodyParserError(error: unknown): error is BodyParserError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { type?: unknown }).type === 'string' &&
    typeof (error as { status?: unknown }).status === 'number'
  );
}

/**
 * Middleware 10 (03 §0): maps any error to problem+json. Never leaks stack traces, database errors,
 * queries or internal ids — unexpected errors become a generic 500 and are logged with the request id.
 * Request validation errors arrive as ApiProblem (from defineRoute); a bare ZodError reaching this point
 * means server-side data failed a schema, so it is deliberately a 500 rather than a 400.
 */
/** Receives unexpected errors (the 500s) for error tracking; set by the entrypoints (Sentry — T0.13). */
export type ErrorReporter = (error: unknown, context: { readonly requestId: string | undefined }) => void;

export function errorMapper(logger: Logger, reportError?: ErrorReporter): ErrorRequestHandler {
  return (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const requestId = getRequestId(res);

    if (error instanceof ApiProblem) {
      res.set(error.headers);
      sendProblem(
        res,
        problemBody(error.status, error.code, { detail: error.detail, errors: error.errors, requestId }),
      );
      return;
    }
    const mapped = error instanceof StateError ? stateProblem(error) : undefined;
    if (mapped) {
      sendProblem(res, problemBody(mapped.status, mapped.code, { requestId }));
      return;
    }
    if (isBodyParserError(error)) {
      if (error.type === 'entity.too.large') {
        sendProblem(res, problemBody(413, 'PAYLOAD_TOO_LARGE', { requestId }));
        return;
      }
      if (error.type === 'entity.parse.failed') {
        sendProblem(res, problemBody(400, 'INVALID_JSON', { requestId }));
        return;
      }
      if (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported') {
        sendProblem(res, problemBody(415, 'UNSUPPORTED_MEDIA_TYPE', { requestId }));
        return;
      }
    }

    logger.error({ err: loggableError(error), requestId }, 'unhandled error');
    reportError?.(error, { requestId });
    sendProblem(res, problemBody(500, 'INTERNAL_ERROR', { requestId }));
  };
}
