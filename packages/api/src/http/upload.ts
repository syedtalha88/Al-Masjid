// Multipart uploads (04 §6 "Files", 01 §5.4–5.5): exactly one file per request, in the form field `file`, parsed with
// @fastify/busboy (DECISIONS #107) after auth and rate limits (defineRoute `upload`). Hard limits — one part, no other
// field, a byte limit — and the bytes stay in memory: nothing is ever written to disk. At most
// MAX_UPLOADS_IN_FLIGHT uploads per process are held at once (DECISIONS #135): parallel 25 MB uploads from one session
// must not exhaust the process's memory for every other admin.
import Busboy, { type BusboyInstance } from '@fastify/busboy';
import type { Request } from 'express';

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
let inFlight = 0;

/** What an upload route accepts. */
export interface UploadLimits {
  /** The largest file accepted; one byte more is refused (the rest is discarded unread). */
  readonly maxBytes: number;
  /** How long to wait for the parser, never for the client (tests only; default {@link PARSER_WAIT_MS}). */
  readonly parserWaitMs?: number;
}

/**
 * The parser works in memory and answers within the same turn of the event loop, however slow the client is. For some
 * malformed bodies it never answers at all; after this time the upload is refused.
 */
export const PARSER_WAIT_MS = 2_000;

/**
 * Reads the one file of a `multipart/form-data` request into memory and hands it to `use`.
 *
 * The upload holds one of the MAX_UPLOADS_IN_FLIGHT places until `use` has settled, or the upload is refused. That does
 * not depend on any event of the connection: the client may be gone before this function is called.
 *
 * @returns what `use` returns; what `use` throws is passed on.
 * @throws ApiProblem 415 UNSUPPORTED_MEDIA_TYPE (not multipart), 413 PAYLOAD_TOO_LARGE (file over `maxBytes`), 400
 *   UPLOAD_INVALID (no file, a second part, any other field, a file under another field name, a malformed body, a client
 *   that left), 503 SERVICE_UNAVAILABLE with `Retry-After` (MAX_UPLOADS_IN_FLIGHT uploads are already being handled).
 */
export async function withUpload<T>(req: Request, limits: UploadLimits, use: (file: Upload) => Promise<T>): Promise<T> {
  if (inFlight >= MAX_UPLOADS_IN_FLIGHT) {
    // The body is read and dropped (never kept), so the client finishes sending and reads the 503 instead of a reset.
    req.resume();
    throw new ApiProblem(503, 'SERVICE_UNAVAILABLE', 'Another upload is in progress.', undefined, {
      'Retry-After': '5',
    });
  }
  inFlight += 1;
  try {
    return await use(await parseOneFile(req, createParser(req, limits), limits.parserWaitMs ?? PARSER_WAIT_MS));
  } finally {
    inFlight -= 1;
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

/** Waits for `answer`, but no longer than `ms`. Resolves to whether the answer came. */
async function cameWithin(answer: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, ms);
  });
  try {
    return await Promise.race([answer.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Feeds the body to the parser piece by piece and returns the one file, or throws the ApiProblem described above.
 *
 * The parser gets no more bytes, and is never told that the body ended, once the upload is refused: it skips the parts
 * after its limit without an 'error' listener, and a body that ends inside such a part would end the whole process
 * (DECISIONS #247). Hence no `req.pipe(busboy)`, which always passes the end on. The rest of the body is read and
 * dropped, so the client finishes sending and gets the answer. That holds too when the parser does not answer in time:
 * leaving the loop early would cut the connection.
 */
async function parseOneFile(req: Request, busboy: BusboyInstance, parserWaitMs: number): Promise<Upload> {
  const result: { upload?: Upload; failure?: ApiProblem } = {};
  const fail = (problem: ApiProblem) => {
    result.failure ??= problem;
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
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('limit', () => {
      fail(new ApiProblem(413, 'PAYLOAD_TOO_LARGE'));
    });
    stream.on('end', () => {
      if (!stream.truncated) result.upload = { bytes: Buffer.concat(chunks), filename, mimeType };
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
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      // No encoding is set on the request, so its chunks are Buffers.
      if (result.failure) continue;
      // One piece at a time: a limit is known before the next piece, or the end, reaches the parser.
      const written = new Promise<void>((next) => {
        busboy.write(chunk, () => {
          next();
        });
      });
      if (!(await cameWithin(written, parserWaitMs))) fail(invalid());
    }
  } catch {
    fail(invalid()); // the connection was cut
  }
  if (!result.failure) {
    busboy.end();
    if (!(await cameWithin(parsed, parserWaitMs))) fail(invalid());
  }
  if (result.failure) throw result.failure;
  if (!result.upload) throw invalid();
  return result.upload;
}
