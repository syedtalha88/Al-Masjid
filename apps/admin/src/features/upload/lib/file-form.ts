// Files for the API (04 §6 "Files"): the size is checked here before anything is sent. The API refuses a file that is too
// large as well, but only after the phone has sent all of it: minutes and mobile data for nothing (DECISIONS #247).
import { ProblemError } from '@mc/shared/http';

/**
 * Refuses a file that the API would refuse for its size.
 *
 * @param maxBytes - the limit of the route it is meant for (`@mc/shared/contracts`).
 * @throws ProblemError 413 `PAYLOAD_TOO_LARGE`, the API's own answer, so `useErrorText` shows the same message.
 */
export function requireSize(file: Blob, maxBytes: number): void {
  if (file.size <= maxBytes) return;
  throw new ProblemError(
    { type: 'about:blank', title: 'Content Too Large', status: 413, code: 'PAYLOAD_TOO_LARGE' },
    undefined,
  );
}

/**
 * The body of an upload: one multipart part named `file` (DECISIONS #107).
 *
 * @param name - the file name to send (default: the file's own, or `blob`).
 * @throws ProblemError like {@link requireSize}.
 */
export function fileForm(file: Blob, maxBytes: number, name?: string): FormData {
  requireSize(file, maxBytes);
  const form = new FormData();
  if (name === undefined) form.append('file', file);
  else form.append('file', file, name);
  return form;
}
