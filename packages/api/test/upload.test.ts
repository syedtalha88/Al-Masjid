// The upload parser alone, without a server (04 §6 "Files", DECISIONS #247): bodies cut at EVERY byte. The whole app with
// real connections and a few chosen cuts is in app.test.ts: hundreds of requests in a row sometimes end Node on Windows.
import { PassThrough } from 'node:stream';

import type { Request } from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiProblem } from '../src/http/problem.ts';
import { MAX_UPLOADS_IN_FLIGHT, type Upload, type UploadLimits, withUpload } from '../src/http/upload.ts';

const BOUNDARY = 'testboundary';
const TYPE = `multipart/form-data; boundary=${BOUNDARY}`;
const FILE = 'name="file"; filename="a.json"';
const part = (disposition: string, content: string, type = 'application/json') =>
  `--${BOUNDARY}\r\nContent-Disposition: form-data; ${disposition}\r\nContent-Type: ${type}\r\n\r\n${content}\r\n`;
const END = `--${BOUNDARY}--\r\n`;
const GOOD = part(FILE, '{"ok":true}') + END;

/** The parts of an Express request that readUpload uses, around a stream the test writes to. */
const fakeRequest = () => {
  const stream = new PassThrough();
  const req = Object.assign(stream, { headers: {}, get: () => TYPE }) as unknown as Request; // minimal shape
  return { stream, req };
};

const readUpload = (req: Request, limits: UploadLimits): Promise<Upload> =>
  withUpload(req, limits, (file) => Promise.resolve(file));

/** The status of the refusal, or 201 with the file's size. */
const outcome = (upload: ReturnType<typeof readUpload>) =>
  upload.then(
    (file) => [201, file.bytes.length],
    (error: unknown) => (error instanceof ApiProblem ? [error.status, error.code] : [500, String(error)]),
  );

const send = async (chunks: readonly string[], ending: 'end' | 'reset' = 'end', maxBytes = 64) => {
  const { stream, req } = fakeRequest();
  const result = outcome(readUpload(req, { maxBytes }));
  for (const chunk of chunks) if (chunk) stream.write(chunk);
  if (ending === 'end') stream.end();
  else setImmediate(() => stream.destroy(new Error('aborted')));
  return result;
};

describe('readUpload: broken bodies never end the process', () => {
  const uncaught: string[] = [];
  const onUncaught = (error: Error) => {
    uncaught.push(error.message);
  };
  beforeEach(() => {
    uncaught.length = 0;
    process.on('uncaughtException', onUncaught);
  });
  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20)); // a late error event
    process.off('uncaughtException', onUncaught);
    expect(uncaught).toEqual([]);
  });

  const bodies = {
    'one file': GOOD,
    'one file in another field': part('name="other"; filename="a.json"', 'x') + END,
    'one text field': part('name="note"', 'x', 'text/plain') + END,
    'file + file': part(FILE, 'one') + part('name="file"; filename="b.json"', 'two') + END,
    'file + text field': part(FILE, 'one') + part('name="note"', 'two', 'text/plain') + END,
    'text field + file': part('name="note"', 'two', 'text/plain') + part(FILE, 'one') + END,
    'three files': part(FILE, 'one').repeat(3) + END,
    'file + a part without a name': part(FILE, 'one') + `--${BOUNDARY}\r\nX-Other: y\r\n\r\ntwo\r\n` + END,
    'a preamble before the file': 'preamble\r\n' + GOOD,
  };

  it.each(Object.entries(bodies))(
    '%s, cut at every byte → 400, by a normal end and by a reset',
    async (_name, body) => {
      const complete = body.lastIndexOf('--\r\n') + 2; // from here on the last boundary is complete
      for (let length = 0; length < complete; length += 1) {
        const cut = body.slice(0, length);
        const half = length >> 1;
        expect([length, ...(await send([cut]))]).toEqual([length, 400, 'UPLOAD_INVALID']);
        expect([length, ...(await send([cut.slice(0, half), cut.slice(half)]))]).toEqual([
          length,
          400,
          'UPLOAD_INVALID',
        ]);
        expect([length, ...(await send([cut], 'reset'))]).toEqual([length, 400, 'UPLOAD_INVALID']);
      }
      expect(await send([GOOD])).toEqual([201, 11]);
    },
  );

  it('a second part of any kind → 400 also when the body is complete', async () => {
    for (const name of ['file + file', 'file + text field', 'three files', 'file + a part without a name'] as const)
      expect([name, ...(await send([bodies[name]]))]).toEqual([name, 400, 'UPLOAD_INVALID']);
  });

  it('a file over the limit → 413, whatever follows it', async () => {
    const big = part(FILE, 'x'.repeat(200_000));
    expect(await send([big + END])).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    expect(await send([big, part(FILE, 'two').slice(0, -8)])).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  });

  it('a good file larger than the stream buffers, in many pieces → every byte arrives', async () => {
    const content = 'x'.repeat(300_000);
    const body = part(FILE, content) + END;
    const chunks = Array.from({ length: Math.ceil(body.length / 7_000) }, (_, i) =>
      body.slice(i * 7_000, (i + 1) * 7_000),
    );
    expect(await send(chunks, 'end', 300_000)).toEqual([201, 300_000]);
  });
});

describe('readUpload: every request gets an answer and gives its slot back', () => {
  const WAIT = 40;
  const header = (disposition: string) => `--${BOUNDARY}\r\nContent-Disposition: ${disposition}\r\n\r\n`;
  /** The answer, or 'none' when there is none long after the parser's limit. */
  const answerOf = (upload: ReturnType<typeof readUpload>) =>
    Promise.race([
      outcome(upload),
      new Promise<string>((resolve) =>
        setTimeout(() => {
          resolve('none');
        }, WAIT * 10),
      ),
    ]);
  const good = async () => {
    const { stream, req } = fakeRequest();
    stream.end(GOOD);
    return answerOf(readUpload(req, { maxBytes: 64, parserWaitMs: WAIT }));
  };

  it.each([
    ['a part whose headers never end', `--${BOUNDARY}\r\n${'y'.repeat(20)}\r\n${END}`],
    ['… and a long one', `--${BOUNDARY}\r\n${'y'.repeat(70_000)}\r\n${END}`],
    ...[10, 20_000, 70_000, 190_000].flatMap((size) => [
      [`a skipped first part of ${String(size)} bytes`, `${header('attachment')}${'y'.repeat(size)}\r\n${END}`],
      [
        `a skipped first part of ${String(size)} bytes, then a file`,
        `${header('attachment')}${'y'.repeat(size)}\r\n${GOOD}`,
      ],
    ]),
  ])('%s → 400, also in pieces, and good uploads still work', async (_name, body) => {
    for (const size of [body.length, 16_384, 5_000]) {
      const { stream, req } = fakeRequest();
      const answer = answerOf(readUpload(req, { maxBytes: 200_000, parserWaitMs: WAIT }));
      for (let at = 0; at < body.length; at += size) stream.write(body.slice(at, at + size));
      stream.end();
      expect([size, await answer]).toEqual([size, [400, 'UPLOAD_INVALID']]);
      expect(stream.readableEnded).toBe(true); // read to its end, so the client can read the answer
    }
    expect(await good()).toEqual([201, 11]);
  });

  it('a request that is closed already → refused, and good uploads still work', async () => {
    for (let i = 0; i <= MAX_UPLOADS_IN_FLIGHT; i += 1) {
      const { stream, req } = fakeRequest();
      const closed = new Promise((resolve) => stream.once('close', resolve));
      stream.destroy();
      await closed;
      expect(await answerOf(readUpload(req, { maxBytes: 64, parserWaitMs: WAIT }))).toEqual([400, 'UPLOAD_INVALID']);
    }
    expect(await good()).toEqual([201, 11]);
  });

  it('an upload is held until its handler has settled, whether it succeeds or throws', async () => {
    let settle: () => void = () => undefined;
    const held = Array.from({ length: MAX_UPLOADS_IN_FLIGHT }, (_, i) => {
      const { stream, req } = fakeRequest();
      stream.end(GOOD);
      return withUpload(req, { maxBytes: 64 }, async (file) => {
        await new Promise<void>((resolve) => {
          const before = settle;
          settle = () => {
            before();
            resolve();
          };
        });
        if (i === 0) throw new Error('handler failed');
        return file.bytes.length;
      });
    });
    const results = Promise.allSettled(held);
    await new Promise((resolve) => setTimeout(resolve, 20)); // all are inside their handler, their bodies are read
    expect(await good()).toEqual([503, 'SERVICE_UNAVAILABLE']);
    settle();
    expect(await results).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled', value: 11 }]);
    expect(await good()).toEqual([201, 11]);
  });

  it('a client that is much slower than the limit for the parser → 201', async () => {
    const { stream, req } = fakeRequest();
    const answer = outcome(readUpload(req, { maxBytes: 64, parserWaitMs: WAIT }));
    for (const piece of [GOOD.slice(0, 30), GOOD.slice(30, -20), GOOD.slice(-20)]) {
      await new Promise((resolve) => setTimeout(resolve, WAIT * 3));
      stream.write(piece);
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT * 3));
    stream.end();
    expect(await answer).toEqual([201, 11]);
  });
});
