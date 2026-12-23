// One build per answer (DECISIONS #234, T9.2): after a publish, thousands of phones ask for the same new version of a
// masjid within seconds. Requests for the same key share one build, and its answer serves the next second too.
// Only for public answers whose key names the version they show: a change moves the version, and with it the key.

/** How long a finished answer is handed out again. */
const HOLD_MS = 1000;
/** How long requests join a build that is still running: one that hangs must not hold up everyone who comes later. */
const JOIN_MS = 5000;
/** The most answers kept at once (a bundle or a feed page is some kB); beyond it the oldest go first. */
const MAX_ANSWERS = 200;

/**
 * Creates a store of shared answers for one kind of answer (one result type per store).
 *
 * @param options - `holdMs`, `joinMs` and `max` (defaults 1 s, 5 s and 200 answers); `now` is a monotonic clock in ms.
 * @returns the function that shares builds. A failed build rejects for everyone who waited for it and is forgotten at
 *   once, so the next request tries again. Callers must not change the answer: others hold the same object.
 */
export function sharedAnswers<T>(
  options: {
    readonly holdMs?: number;
    readonly joinMs?: number;
    readonly max?: number;
    readonly now?: () => number;
  } = {},
): (key: string, build: () => Promise<T>) => Promise<T> {
  const { holdMs = HOLD_MS, joinMs = JOIN_MS, max = MAX_ANSWERS, now = () => performance.now() } = options;
  interface Entry {
    readonly answer: Promise<T>;
    /** Until when it is given to others; set again when the build is done. */
    until: number;
  }
  const entries = new Map<string, Entry>();
  return (key, build) => {
    const known = entries.get(key);
    if (known && now() < known.until) return known.answer;
    entries.delete(key); // a Map keeps the order of insertion: the newest goes to the end
    const entry: Entry = { answer: build(), until: now() + joinMs };
    entries.set(key, entry);
    for (const oldest of entries.keys()) {
      if (entries.size <= max) break;
      entries.delete(oldest);
    }
    entry.answer.then(
      () => {
        entry.until = now() + holdMs;
      },
      () => {
        if (entries.get(key) === entry) entries.delete(key);
      },
    );
    return entry.answer;
  };
}
