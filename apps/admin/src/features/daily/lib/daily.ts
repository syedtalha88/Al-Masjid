// B6 Hadith / Ayah / Dua of the day (07 B6, DECISIONS #254, 00 §4.3 Daily, PHASE_03 T3.7): the draft (a verified library entry, or only the masjid's
// voice note — DECISIONS #213 — and the optional note; no free-form hadith/ayah text), the publish body, the item the preview renders and the topic chips of
// the "Choose another" search.
import {
  type AdminLibraryEntry,
  type DAILY_KINDS,
  DAILY_NOTE_MAX,
  type DailyContentPublish,
} from '@mc/shared/contracts';
import type { FeedItem } from '@mc/shared/contracts/public';

import type { ItemEditing } from '../../publish/use-publish.ts';
import { voiceBody, type VoiceDraftFields } from '../../voice/lib/voice.ts';

export type DailyKind = (typeof DAILY_KINDS)[number];
/** The words that differ per kind (`admin:daily.*`). */
export const DAILY_TEXT = {
  hadith: { today: 'daily.todayHadith', none: 'daily.noneHadith', search: 'daily.searchHadith' },
  ayah: { today: 'daily.todayAyah', none: 'daily.noneAyah', search: 'daily.searchAyah' },
  dua: { today: 'daily.todayDua', none: 'daily.noneDua', search: 'daily.searchDua' },
} as const satisfies Readonly<Record<DailyKind, object>>;

export interface DailyDraft extends VoiceDraftFields {
  readonly kind: DailyKind;
  /** `null`: a voice note alone (DECISIONS #213) — then the recording is required. */
  readonly entry: AdminLibraryEntry | null;
  /** As typed; trimmed when published (empty = no note). */
  readonly note: string;
  /** The masjid already published one of this kind today — the preview repeats the warning. */
  readonly publishedToday: boolean;
  /** Set when the draft edits a published post (B12, T3.9): the last step saves instead of publishing. */
  readonly editing?: ItemEditing;
}

/** A new draft for the chosen entry. */
export function draftForEntry(kind: DailyKind, entry: AdminLibraryEntry, publishedToday: boolean): DailyDraft {
  return { kind, entry, note: '', publishedToday };
}

/** A new draft without a library entry: the admin records or picks a voice note (DECISIONS #213). */
export function draftForVoice(kind: DailyKind, publishedToday: boolean): DailyDraft {
  return { kind, entry: null, note: '', publishedToday };
}

/** A voice-only draft still waits for its recording. */
export function voiceMissing(draft: DailyDraft): boolean {
  return draft.entry === null && !draft.voice;
}

/** The note as published: trimmed, `undefined` when empty. */
export function noteOf(draft: DailyDraft): string | undefined {
  const note = draft.note.trim();
  return note === '' ? undefined : note;
}

/**
 * The body of `POST /items/daily-content`; `null` when the note is too long (the field also stops at the limit) or a
 * voice-only draft has no recording yet.
 */
export function dailyPublishBody(draft: DailyDraft, notify: boolean): DailyContentPublish | null {
  const note = noteOf(draft);
  if ((note !== undefined && note.length > DAILY_NOTE_MAX) || voiceMissing(draft)) return null;
  const source = draft.entry ? { libraryId: draft.entry.id } : { kind: draft.kind };
  return { ...source, ...(note === undefined ? {} : { note }), ...voiceBody(draft, true), notify };
}

const PREVIEW_ID = 'previewDaily';

/** The item musallis will receive — the preview renders it in the Hadith & Quran "Today's" hero card. */
export function dailyPreviewItem(draft: DailyDraft, masjidId: string, now: Date): FeedItem {
  const note = noteOf(draft);
  const { entry } = draft;
  return {
    publicId: PREVIEW_ID,
    masjidId,
    type: 'daily_content',
    audience: 'everyone',
    isImportant: false,
    publishedAt: now.toISOString(),
    ...voiceBody(draft, true),
    daily: {
      kind: draft.kind,
      ...(note === undefined ? {} : { note }),
      ...(entry
        ? {
            library: {
              id: entry.id,
              kind: entry.kind,
              arabic: entry.arabic,
              transliteration: entry.transliteration,
              translation: entry.translation,
              reference: entry.reference,
              sourceName: entry.sourceName,
              sourceLicense: entry.sourceLicense,
            },
          }
        : {}),
    },
  };
}

/** Topic chips for the search: the most used tags among `entries`, then alphabetical; at most `max`. */
export function topicChips(entries: readonly AdminLibraryEntry[], max = 8): string[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, max)
    .map(([tag]) => tag);
}
