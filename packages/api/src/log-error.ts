// What a log line may say about an error (CLAUDE.md §6 Logging, 04 §10; review of DECISIONS #232, AN1). Libraries hang data on their
// errors: ioredis the refused command with every argument (a push address and its keys, or the Redis password itself),
// the MongoDB driver the rejected document, web-push the subscription, nodemailer the recipients. So nothing is copied
// from an error except the fields named here, and its text goes through the scrubber that Sentry events pass too.
import { scrubString } from '@mc/shared/observability';

/** The log's view of an error: plain, bounded, and without data. */
export interface LoggedError {
  readonly name: string;
  readonly message?: string;
  readonly code?: string | number;
  readonly codeName?: string;
  readonly status?: number;
  readonly syscall?: string;
  /** Code locations only (`at …` lines). */
  readonly stack?: string;
  readonly cause?: LoggedError;
  /** The first few errors of an `AggregateError` (a refused connection has one per address). */
  readonly errors?: readonly LoggedError[];
}

const MAX_MESSAGE = 500;
const MAX_FRAMES = 20;
const MAX_NESTED = 3;
const CODE = /^[\w.-]{1,64}$/;

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const codeText = (value: unknown): string | undefined => {
  const found = text(value);
  return found !== undefined && CODE.test(found) ? found : undefined;
};

/**
 * An error's message as a log may keep it: scrubbed of addresses, numbers, ids and tokens, URLs cut to their host (the
 * path of a push address is the secret), UPI IDs removed, and at most 500 characters.
 *
 * @param name - the error's name: the MongoDB driver quotes documents and keys in braces, so its texts end there.
 */
export function safeErrorText(message: string, name = ''): string {
  const quoted = name.startsWith('Mongo') ? message.replace(/\{[^]*/, '[redacted]') : message;
  return scrubString(quoted)
    .replace(/(\bhttps?:\/\/[^\s/"'`<>]+)\/[^\s"'`<>]+/gi, '$1/[path]')
    .replace(/[\w.+-]{2,}@[a-z][a-z0-9]+\b/gi, '[address]')
    .slice(0, MAX_MESSAGE);
}

/** The `at …` lines at the end of a stack; the text above them repeats the message. */
function frames(stack: string, message: string): string | undefined {
  const lines = (message === '' ? stack : stack.replace(message, '')).split('\n');
  const found: string[] = [];
  for (const line of lines.reverse()) {
    if (!/^\s+at /.test(line)) break;
    found.unshift(line);
  }
  return found.length === 0 ? undefined : found.slice(0, MAX_FRAMES).join('\n');
}

/**
 * The part of an error that may be logged. Takes anything that was thrown; never throws and never returns the input.
 *
 * @returns a plain copy with allow-listed fields for an object, scrubbed text for a string, otherwise the type's name.
 */
export function loggedError(error: unknown, depth = 0): LoggedError | string {
  if (typeof error === 'string') return safeErrorText(error);
  if (typeof error !== 'object' || error === null) return error === undefined ? 'undefined' : typeof error;
  const field = (key: string): unknown => {
    try {
      return Reflect.get(error, key);
    } catch {
      return undefined; // a getter that throws
    }
  };
  const nested = (value: unknown): LoggedError | undefined => {
    if (typeof value !== 'object' || value === null || depth >= MAX_NESTED) return undefined;
    const logged = loggedError(value, depth + 1);
    return typeof logged === 'string' ? undefined : logged;
  };
  const name = codeText(field('name')) ?? 'Error';
  const rawMessage = text(field('message'));
  const code = field('code');
  const codeValue = typeof code === 'number' ? code : codeText(code);
  const codeName = codeText(field('codeName'));
  const status = field('status') ?? field('statusCode');
  const syscall = codeText(field('syscall'));
  const stack = text(field('stack'));
  const at = stack === undefined ? undefined : frames(stack, rawMessage ?? '');
  const cause = nested(field('cause'));
  const list = field('errors');
  const errors = Array.isArray(list)
    ? list.slice(0, 5).flatMap((entry: unknown) => {
        const logged = nested(entry);
        return logged === undefined ? [] : [logged];
      })
    : [];
  return {
    name,
    ...(rawMessage === undefined ? {} : { message: safeErrorText(rawMessage, name) }),
    ...(codeValue === undefined ? {} : { code: codeValue }),
    ...(codeName === undefined ? {} : { codeName }),
    ...(typeof status === 'number' ? { status } : {}),
    ...(syscall === undefined ? {} : { syscall }),
    ...(at === undefined ? {} : { stack: at }),
    ...(cause === undefined ? {} : { cause }),
    ...(errors.length === 0 ? {} : { errors }),
  };
}

const isPlain = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** `value` with every error in it (also inside plain objects and lists) replaced by its {@link loggedError}. */
export function withoutRawErrors(value: unknown, depth = 0): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Error) return loggedError(value);
  if (depth >= 4) return value;
  if (Array.isArray(value)) return value.map((item: unknown) => withoutRawErrors(item, depth + 1));
  if (!isPlain(value)) return value; // a request, a response, a date: they have their own serializers
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutRawErrors(item, depth + 1)]));
}
