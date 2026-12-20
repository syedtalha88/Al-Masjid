// A voice note in a publish flow's draft (07 B14, DECISIONS #126, DECISIONS #127): the uploaded recording and, when a
// published post being edited already has one, its title — no title is asked for any more (DECISIONS #213).

export const VOICE_TITLE_MAX = 120;

/** A recording stored by `POST /audio`; `url` plays it in the admin's previews (a blob URL; `null` when editing). */
export interface AttachedVoice {
  readonly key: string;
  readonly durationS: number;
  readonly peaks: readonly number[];
  readonly url: string | null;
}

/** The draft fields every flow shares (optional, so existing drafts stay as they were). */
export interface VoiceDraftFields {
  readonly voice?: AttachedVoice | null | undefined;
  readonly voiceTitle?: string | undefined;
}

/**
 * The voice part of a publish / edit body and of the preview item: `voice` and, on a post without a title of its own,
 * the title it already had (an edit keeps it; at most 120 characters). Empty without a voice note (the server refuses a
 * title alone).
 */
export function voiceBody(
  fields: VoiceDraftFields,
  needsTitle: boolean,
): { voice?: { key: string; durationS: number; peaks: number[] }; title?: string } {
  if (!fields.voice) return {};
  const { key, durationS, peaks } = fields.voice;
  const title = (fields.voiceTitle ?? '').trim().slice(0, VOICE_TITLE_MAX);
  return { voice: { key, durationS, peaks: [...peaks] }, ...(needsTitle && title !== '' ? { title } : {}) };
}
