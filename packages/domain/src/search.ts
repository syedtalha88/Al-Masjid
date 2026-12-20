// Search text for the Content Library (02 content_library.search_text, PHASE_03 T3.4): the data layer stores the
// normalized text of an entry, and a query is normalized the same way, so "ṣabr" finds "Sabr" and Arabic typed without
// harakat finds the vowelled text. Only marks that are diacritics are removed — Devanagari and Telugu vowel signs are
// combining marks too, but they are letters of the word and stay. Letters written in more than one way fold to one
// (DECISIONS #214): the Quran's alef wasla ٱ (no keyboard types it) → ا, ة → ه, ى → ي, the Urdu / Persian ی ے ک ہ ھ ە
// → ي ي ك ه ه ه; Arabic-Indic, Persian, Devanagari and Telugu digits → 0–9; the Devanagari nukta is dropped (क़ = क).

/** Longest `search_text` the validator admits (02 §2). */
export const SEARCH_TEXT_MAX = 20_000;
/** Words of a query used at most; more only narrow an AND search that is already narrow. */
export const SEARCH_TERMS_MAX = 8;
// Longer queries are cut before normalizing (an admin types a word or two, or taps a chip).
const QUERY_MAX = 200;

// Latin combining diacritics (after NFKD) · Arabic harakat, shadda, sukun, hamza/madda marks, superscript alef ·
// Quranic annotation marks · tatweel · invisible characters typed and stored text may differ in (ZWSP/ZWNJ/ZWJ,
// direction marks and controls, word joiner, BOM, soft hyphen).
const STRIP =
  /[\u093C\u0300-\u036F\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF\u00AD]/gu;
/** One spelling per letter (DECISIONS #214) — applied after NFKD and mark removal. */
const FOLD: Readonly<Record<string, string>> = {
  '\u0671': '\u0627', // ٱ alef wasla → ا
  '\u0629': '\u0647', // ة ta marbuta → ه
  '\u0649': '\u064A', // ى alef maksura → ي
  '\u06CC': '\u064A', // ی Farsi yeh → ي
  '\u06D2': '\u064A', // ے yeh barree → ي
  '\u06A9': '\u0643', // ک keheh → ك
  '\u06C1': '\u0647', // ہ heh goal → ه
  '\u06BE': '\u0647', // ھ heh doachashmee → ه
  '\u06D5': '\u0647', // ە ae → ه
};
/** Every character `FOLD` rewrites — text still holding one was normalized before DECISIONS #214. */
export const UNFOLDED =
  /[\u093C\u0671\u0629\u0649\u06CC\u06D2\u06A9\u06C1\u06BE\u06D5\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u0C66-\u0C6F]/u;
const FOLDABLE = /[\u0671\u0629\u0649\u06CC\u06D2\u06A9\u06C1\u06BE\u06D5]/gu;
// Arabic-Indic, Persian (Urdu), Devanagari and Telugu digits → ASCII.
const DIGITS = /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u0C66-\u0C6F]/gu;
const DIGIT_ZERO = [0x0660, 0x06f0, 0x0966, 0x0c66];
const asciiDigit = (char: string): string => {
  const code = char.codePointAt(0) ?? 0;
  const zero = DIGIT_ZERO.find((start) => code >= start && code <= start + 9) ?? code;
  return String(code - zero);
};
// Everything that is not part of a word becomes a word break.
const NON_WORD = /[^\p{L}\p{N}\p{M}]+/gu;

/**
 * Normalizes text for search: NFKD, lower case, diacritics and invisible characters removed, letter variants and
 * digits folded, punctuation and runs of spaces collapsed to single spaces, trimmed. Idempotent.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .normalize('NFKD')
    .replace(STRIP, '')
    .replace(FOLDABLE, (char) => FOLD[char] ?? char)
    .replace(DIGITS, asciiDigit)
    .replace(NON_WORD, ' ')
    .trim();
}

/**
 * The words of a search query, normalized, unique, in typed order, at most {@link SEARCH_TERMS_MAX}. Terms never
 * contain quotes or backslashes, so a caller may wrap each in quotes (MongoDB `$text` AND search).
 *
 * @returns `[]` when the query has no word at all.
 */
export function searchTerms(query: string): string[] {
  const words = normalizeSearch(query.slice(0, QUERY_MAX)).split(' ');
  return [...new Set(words.filter((word) => word.length > 0))].slice(0, SEARCH_TERMS_MAX);
}

type LocaleTexts = Readonly<Partial<Record<'en' | 'hi' | 'ur' | 'te', string>>>;

/** The fields of a library entry that are searched. */
export interface SearchableEntry {
  readonly arabic: string;
  readonly transliteration: LocaleTexts;
  readonly translation: LocaleTexts;
  readonly reference: string;
  readonly tags: readonly string[];
}

/**
 * `search_text` of a library entry: reference, tags, English translation, Arabic, the other translations and the
 * transliterations — normalized. When longer than {@link SEARCH_TEXT_MAX} it is cut at the last whole word, so the
 * short identifying fields at the front always survive.
 */
export function librarySearchText(entry: SearchableEntry): string {
  const parts = [
    entry.reference,
    ...entry.tags,
    entry.translation.en,
    entry.arabic,
    entry.translation.hi,
    entry.translation.ur,
    entry.translation.te,
    entry.transliteration.en,
    entry.transliteration.hi,
    entry.transliteration.ur,
    entry.transliteration.te,
  ];
  const text = normalizeSearch(parts.filter((part) => part !== undefined).join(' '));
  if (text.length <= SEARCH_TEXT_MAX) return text;
  const cut = text.lastIndexOf(' ', SEARCH_TEXT_MAX);
  return text.slice(0, cut > 0 ? cut : SEARCH_TEXT_MAX);
}

/** "surah" as admins type it, normalized (English spellings, Arabic / Urdu, Hindi, Telugu). */
const SURAH_WORDS = new Set(
  ['quran', 'quraan', 'koran', 'surah', 'sura', 'surat', 'suraa', 'سوره', 'سورت', 'सूरह', 'सूरा', 'సూరా', 'సూరహ్'].map(
    (word) => normalizeSearch(word),
  ),
);

/** A Quran reference typed into the library search (DECISIONS #214). */
export interface QuranReferenceQuery {
  readonly surah: number;
  /** Absent: the whole surah. */
  readonly ayah?: number;
  /** One number alone (no "surah" word): a surah when looking at ayat, an ordinary word otherwise. */
  readonly bare: boolean;
}

/**
 * Reads "2:255", "2 255", "surah 36", "Quran 2:255", "٢:٢٥٥", "36" (bare) out of a library search.
 *
 * @returns the reference (surah 1–114, ayah 1–286), or `null` when the query is not one.
 */
export function quranReferenceQuery(query: string): QuranReferenceQuery | null {
  const words = searchTerms(query);
  const named = words[0] !== undefined && SURAH_WORDS.has(words[0]);
  const numbers = named ? words.slice(1) : words;
  if (numbers.length === 0 || numbers.length > 2 || !numbers.every((word) => /^\d{1,3}$/.test(word))) return null;
  const surah = Number(numbers[0]);
  const ayah = numbers[1] === undefined ? undefined : Number(numbers[1]);
  if (surah < 1 || surah > 114 || (ayah !== undefined && (ayah < 1 || ayah > 286))) return null;
  return { surah, ...(ayah === undefined ? {} : { ayah }), bare: !named && ayah === undefined };
}

/** `text` as a literal inside a regular expression. */
export const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
