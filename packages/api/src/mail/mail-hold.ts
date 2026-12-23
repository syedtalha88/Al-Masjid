// Notices about the same account, merged (review of DECISIONS #232, AN5). Whoever has an admin's phone can log in and end the
// session again and again; one mail each time would use up the day's sending allowance, and then no login code reaches any
// admin. So the first notice goes out at once, and what follows within the hold is one mail at its end. The hold doubles
// while more keeps coming: about eight mails on the first day, four a day after that, however often it happens.
// In memory, per process: another copy of api-admin sends its own first mail. The pushes to the phones are never held.

/** The first hold after a mail; it doubles up to {@link MAX_HOLD_MS}, and is over once a hold passes without news. */
export const FIRST_HOLD_MS = 15 * 60_000;
export const MAX_HOLD_MS = 6 * 60 * 60_000;
/** Events a merged mail lists (the latest ones). */
const MAX_LISTED = 5;

export interface MailHold {
  /**
   * Sends now, or keeps `event` for the merged mail when one with this key just went out.
   *
   * @param key - what is merged: the kind of notice and the address it goes to.
   * @param send - mails these events, oldest first; `more` were left out. Must not reject.
   */
  offer<T>(key: string, event: T, send: (events: readonly T[], more: number) => Promise<void>): void;
  /** Sends everything kept back (the process is about to end). */
  flush(): Promise<void>;
}

interface Held {
  timer: NodeJS.Timeout;
  holdMs: number;
  /** The merged mail so far, or `null` when nothing came since the last mail. */
  waiting: { events: unknown[]; more: number; send: () => Promise<void> } | null;
}

/** @returns an empty hold; share one between the notices of a process. */
export function createMailHold(): MailHold {
  const held = new Map<string, Held>();
  const start = (key: string, holdMs: number): void => {
    const timer = setTimeout(() => {
      const waiting = held.get(key)?.waiting;
      held.delete(key);
      if (!waiting) return;
      start(key, Math.min(holdMs * 2, MAX_HOLD_MS));
      void waiting.send();
    }, holdMs);
    timer.unref();
    held.set(key, { timer, holdMs, waiting: null });
  };
  return {
    offer(key, event, send) {
      const entry = held.get(key);
      if (!entry) {
        start(key, FIRST_HOLD_MS);
        void send([event], 0);
        return;
      }
      const events = [...((entry.waiting?.events ?? []) as (typeof event)[]), event]; // one kind of event per key
      const listed = events.slice(-MAX_LISTED);
      const more = (entry.waiting?.more ?? 0) + events.length - listed.length;
      entry.waiting = { events: listed, more, send: () => send(listed, more) };
    },
    async flush() {
      const entries = [...held.values()];
      held.clear();
      await Promise.all(
        entries.flatMap(({ timer, waiting }) => {
          clearTimeout(timer);
          return waiting ? [waiting.send()] : [];
        }),
      );
    },
  };
}
