// A draft shared by the pushed screens of one publish flow (B5 notice, B6 hadith/ayah — the phone's back button steps
// back through the flow): one draft in memory, read with `useSyncExternalStore`. Opening the flow from Home starts a
// new draft; a reload loses it (the later screens then send the admin back to the first step).
import { useSyncExternalStore } from 'react';

export interface DraftStore<Draft> {
  /** Replaces the draft (`null` clears it after publishing). */
  readonly set: (draft: Draft | null) => void;
  /** The current draft, re-rendering on every change. */
  readonly useDraft: () => Draft | null;
}

/** Empties one store each; the stores live as long as the page. */
const emptyStore = new Set<() => void>();
let owner: string | null = null;

/**
 * The drafts on this page belong to `adminId`: somebody else's are dropped (a dua draft may name a person). The same admin
 * keeps theirs after logging in again. Called with every answer to "who is signed in", before a screen is shown.
 */
export function draftsBelongTo(adminId: string): void {
  if (owner !== null && owner !== adminId) for (const empty of emptyStore) empty();
  owner = adminId;
}

/** A new, empty draft store for one flow. */
export function createDraftStore<Draft>(): DraftStore<Draft> {
  let current: Draft | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const set = (draft: Draft | null) => {
    current = draft;
    for (const listener of listeners) listener();
  };
  emptyStore.add(() => {
    set(null);
  });
  return {
    set,
    useDraft: () => useSyncExternalStore(subscribe, () => current),
  };
}
