// Multipart uploads (04 §6 "Files", 01 §5.4–5.5): exactly one file per request, in the form field `file`, parsed with
// @fastify/busboy (DECISIONS #107) after auth and rate limits (defineRoute `upload`). Hard limits — one part, no other
// field, a byte limit — and the bytes stay in memory: nothing is ever written to disk. At most
// MAX_UPLOADS_IN_FLIGHT uploads per process are held at once (DECISIONS #135), one per admin: parallel 25 MB uploads must
// not exhaust the process's memory, and nobody may keep the others from uploading (DECISIONS #247).
import Busboy, { type BusboyInstance } from '@fastify/busboy';
import type { Request } from 'express';

import { liftBodyTime } from './body-time.ts';
import { ApiProblem } from './problem.ts';

/** The multipart form field that carries the file. */
export const UPLOAD_FIELD = 'file';

/** One uploaded file. `filename` and `mimeType` are what the client claims — check content, never trust these. */
export interface Upload {
  readonly bytes: Buffer;
  readonly filename: string;
  readonly mimeType: string;
}

/** Is the request body `multipart/form-data`? */
export const isMultipart = (req: Request): boolean => typeof req.is('multipart/form-data') === 'string';

const invalid = () => new ApiProblem(400, 'UPLOAD_INVALID');

/** Uploads held in memory at once per process: 2 × 25 MB (and its copies) stays well inside api-admin's 384 MB. */
export const MAX_UPLOADS_IN_FLIGHT = 2;
/** Who holds a place (`undefined`: nobody known, only in tests). One entry per place. */
const places = new Set<{ readonly holder: string | undefined }>();

/** An upload may take this long to arrive (03 §0): 25 MB, the largest file, at about 1.8 Mbit/s. */
export const UPLOAD_TIME_MS = 120_000;

/**
 * An upload of which nothing arrives for this long is refused, so that a client that is gone doesn't keep its place.
 * An honest phone must not be hit: on patchy 4G it is often without a connection for 5 to 10 s (a change of cell, a
 * tunnel), and after that TCP sends again only after a wait that doubles each time (1, 2, 4, 8 s: 15 s in all).
 */
export const UPLOAD_STALL_MS = 20_000;

/** The handler only checks the file and passes it on (its own limits: 20 to 30 s). Still busy after this: something hangs. */
export const HANDLER_WARN_MS = 120_000;

/** Room for the multipart lines around the file (boundary, part headers, a long file name) in `Content-Length`. */
const FRAME_BYTES = 16 * 1024;

/** What an upload route accepts. */
export interface UploadLimits {
  /** The largest file accepted; one byte more is refused (the rest is discarded unread). */
  readonly maxBytes: number;
  /** How long to wait for the parser, never for the client (tests only; default {@link PARSER_WAIT_MS}). */
  readonly parserWaitMs?: number;
  /** How long the body may take in all, and between two pieces (tests only; defaults {@link UPLOAD_TIME_MS}, {@link UPLOAD_STALL_MS}). */
  readonly timeMs?: number;
  readonly stallMs?: number;
  /** When a busy handler is reported (tests only; default {@link HANDLER_WARN_MS}). */
  readonly handlerWarnMs?: number;
}

/** Who uploads, and what to do when the handler hangs. */
export interface UploadContext {
  /** The admin: one upload at a time each. */
  readonly holder?: string | undefined;
  /** Called once when the handler is still busy after `handlerWarnMs`: the place stays taken until it has settled. */
  readonly onHandlerStuck?: () => void;
}

/**
 * The parser works in memory and answers within the same turn of the event loop, however slow the client is. For some
 * malformed bodies it never answers at all; after this time the upload is refused.
 */
export const PARSER_WAIT_MS = 2_000;

const busy = () =>
  new ApiProblem(503, 'SERVICE_UNAVAILABLE', 'Another upload is in progress.', undefined, { 'Retry-After': '5' });

/** Takes a place, or returns `undefined` when all are taken or `holder` has one. The result gives it back, once. */
function takePlace(holder: string | undefined): (() => void) | undefined {
  if (places.size >= MAX_UPLOADS_IN_FLIGHT) return undefined;
  if (holder !== undefined && [...places].some((place) => place.holder === holder)) return undefined;
  const place = { holder };
  places.add(place);
  return () => {
    places.delete(place);
  };
}

/**
 * Reads the one file of a `multipart/form-data` request into memory and hands it to `use`. Call it only after login,
 * rate limits and every check that doesn't need the file: from here on the body may take {@link UPLOAD_TIME_MS}.
 *
 * The upload holds one of the MAX_UPLOADS_IN_FLIGHT places until `use` has settled, or until the upload is refused: the
 * rest of a refused body is read without a place, because none of it is kept. That does not depend on any event of the
 * connection: the client may be gone before this function is called.
 *
 * @returns what `use` returns; what `use` throws is passed on.
 * @throws ApiProblem 415 UNSUPPORTED_MEDIA_TYPE (not multipart), 413 PAYLOAD_TOO_LARGE (file over `maxBytes`), 400
 *   UPLOAD_INVALID (no file, a second part, any other field, a file under another field name, a malformed body, a client
 *   that left), 400 REQUEST_TIMEOUT (nothing arrived for `stallMs`, or not everything within `timeMs`), 503
 *   SERVICE_UNAVAILABLE with `Retry-After` (all places are taken, or this holder has one).
 */
export async function withUpload<T>(
  req: Request,
  limits: UploadLimits,
  use: (file: Upload) => Promise<T>,
  context: UploadContext = {},
): Promise<T> {
  if (Number(req.headers['content-length'] ?? '0') > limits.maxBytes + FRAME_BYTES) {
    // Refused without a place or a parser. The client still finishes sending, so it gets the answer and not a reset.
    liftBodyTime(req);
    const pieces = piecesOf(req, limits);
    while ((await pieces()) instanceof Uint8Array);
    throw new ApiProblem(413, 'PAYLOAD_TOO_LARGE');
  }
  const giveBack = takePlace(context.holder);
  if (!giveBack) {
    // The body is read and dropped (never kept), so the client finishes sending and reads the 503 instead of a reset.
    req.resume();
    throw busy();
  }
  let warning: NodeJS.Timeout | undefined;
  try {
    const parser = createParser(req, limits);
    liftBodyTime(req);
    const file = await parseOneFile(req, parser, limits, giveBack);
    warning = setTimeout(() => context.onHandlerStuck?.(), limits.handlerWarnMs ?? HANDLER_WARN_MS);
    warning.unref();
    return await use(file);
  } finally {
    clearTimeout(warning);
    giveBack();
  }
}

function createParser(req: Request, limits: UploadLimits): BusboyInstance {
  try {
    return new Busboy({
      headers: { ...req.headers, 'content-type': req.get('content-type') ?? '' },
      limits: { files: 1, fields: 0, parts: 1, fileSize: limits.maxBytes, headerPairs: 20 },
    });
  } catch {
    throw new ApiProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the file as multipart/form-data.');
  }
}

const LATE = Symbol('late');

/** What `answer` resolves to, or LATE when that takes longer than `ms`. */
async function within<T>(answer: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => {
      resolve(LATE);
    }, ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The body piece by piece: each call resolves to the next piece, `end`, `cut` (the connection was cut) or `slow` (over
 * the time limits). After `slow` nothing more is read, and the connection is closed once the answer is sent.
 */
function piecesOf(req: Request, { timeMs = UPLOAD_TIME_MS, stallMs = UPLOAD_STALL_MS }: UploadLimits) {
  const until = performance.now() + timeMs;
  // Not `for await`: leaving such a loop early would cut the connection before the answer is sent. No encoding is set on
  // the request, so its chunks are Buffers.
  const body = (req as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
  return async (): Promise<Buffer | 'end' | 'cut' | 'slow'> => {
    const left = until - performance.now();
    try {
      const piece = left > 0 ? await within(body.next(), Math.min(stallMs, left)) : LATE;
      if (piece !== LATE) return piece.done === true ? 'end' : piece.value;
    } catch {
      return 'cut';
    }
    req.res?.set('Connection', 'close');
    return 'slow';
  };
}

/**
 * Feeds the body to the parser piece by piece and returns the one file, or throws the ApiProblem described above.
 *
 * The parser gets no more bytes, and is never told that the body ended, once the upload is refused: it skips the parts
 * after its limit without an 'error' listener, and a body that ends inside such a part would end the whole process
 * (DECISIONS #247). Hence no `req.pipe(busboy)`, which always passes the end on. The rest of the body is read and
 * dropped, so the client finishes sending and gets the answer. That holds too when the parser does not answer in time.
 *
 * @param onRefused - called when the upload is refused, before the rest is read: nothing of the file is kept any more.
 */
async function parseOneFile(
  req: Request,
  busboy: BusboyInstance,
  limits: UploadLimits,
  onRefused: () => void,
): Promise<Upload> {
  const parserWaitMs = limits.parserWaitMs ?? PARSER_WAIT_MS;
  const result: { upload?: Upload | undefined; failure?: ApiProblem } = {};
  let chunks: Buffer[] = [];
  const fail = (problem: ApiProblem) => {
    if (result.failure) return;
    result.failure = problem;
    result.upload = undefined;
    chunks = [];
    onRefused();
  };
  busboy.on('file', (field, stream, filename, _encoding, mimeType) => {
    // First of all, whatever the field: a body that ends inside the file emits 'error' on the file's own stream, and
    // without a listener that ends the whole process too.
    stream.on('error', () => {
      fail(invalid());
    });
    if (field !== UPLOAD_FIELD) {
      fail(invalid());
      stream.resume();
      return;
    }
    stream.on('data', (chunk: Buffer) => {
      if (!result.failure) chunks.push(chunk);
    });
    stream.on('limit', () => {
      fail(new ApiProblem(413, 'PAYLOAD_TOO_LARGE'));
    });
    stream.on('end', () => {
      if (!stream.truncated && !result.failure) result.upload = { bytes: Buffer.concat(chunks), filename, mimeType };
      chunks = [];
    });
  });
  for (const event of ['field', 'partsLimit', 'filesLimit', 'fieldsLimit'] as const) {
    busboy.on(event, () => {
      fail(invalid());
    });
  }
  const parsed = new Promise<void>((resolve) => {
    busboy.on('error', () => {
      fail(invalid());
      resolve();
    });
    busboy.on('finish', resolve);
  });
  const nextPiece = piecesOf(req, limits);
  let piece = await nextPiece();
  for (; piece instanceof Uint8Array; piece = await nextPiece()) {
    const chunk = piece;
    if (result.failure) continue;
    // One piece at a time: a limit is known before the next piece, or the end, reaches the parser.
    const written = new Promise<void>((next) => {
      busboy.write(chunk, () => {
        next();
      });
    });
    if ((await within(written, parserWaitMs)) === LATE) fail(invalid());
  }
  if (piece === 'cut') fail(invalid());
  if (piece === 'slow') fail(new ApiProblem(400, 'REQUEST_TIMEOUT'));
  if (!result.failure) {
    busboy.end();
    if ((await within(parsed, parserWaitMs)) === LATE) fail(invalid());
  }
  if (result.failure) throw result.failure;
  if (!result.upload) throw invalid();
  return result.upload;
}
