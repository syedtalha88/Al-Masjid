// Job deadlines (F62): a processor that takes the run's AbortSignal stops between sends / pages and ends with this.

/**
 * The error an aborted run ends with.
 *
 * @returns the signal's reason when it is an Error (the worker aborts with a `JobTimeoutError`), otherwise a generic one.
 */
export function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error('job aborted');
}
