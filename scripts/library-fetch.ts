// Builds Content Library import files from two free, scholar-reviewed sources (demo plan D2, DECISIONS #196):
//   QuranEnc.com  (Rowwad Translation Center / Encyclopedia of the Noble Quran) — ayat + Quranic duas
//   HadeethEnc.com (Encyclopedia of Translated Prophetic Hadiths, same publisher) — hadith, duas, adhkar
// CLAUDE.md §2.3: nothing here is written by hand — every Arabic text and translation is copied verbatim from the
// sources' APIs (their terms: no modification, credit + version, no ads). This file only chooses *references* (which
// surahs / ayat / categories); a scholar reviews every entry before it is verified in Super Admin → Library (O63).
//
// Run: node scripts/library-fetch.ts            (answers are cached in node_modules/.cache/library-fetch)
// Out: content/library/*.json  — import files (≤ 500 entries each) + content/library/REPORT.md
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIBRARY_IMPORT_FORMAT,
  LIBRARY_IMPORT_MAX_ENTRIES,
  libraryImportRowSchema,
  libraryTagSchema,
} from '../packages/shared/src/contracts/library.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'content', 'library');
const CACHE = join(ROOT, 'node_modules', '.cache', 'library-fetch');
const TODAY = new Date().toISOString().slice(0, 10);
const LANGS = ['en', 'hi', 'ur', 'te'] as const;
type Lang = (typeof LANGS)[number];

// --- polite, cached HTTP -----------------------------------------------------------------------------------------------

let last = 0;
/** GET a JSON document: cached on disk, at most ~4 requests a second, 3 tries. */
async function getJson(url: string): Promise<unknown> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  for (let attempt = 1; ; attempt += 1) {
    const wait = last + 250 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last = Date.now();
    try {
      const response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'library-fetch/1' } });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const text = await response.text();
      const json = JSON.parse(text) as unknown;
      writeFileSync(file, text);
      return json;
    } catch (error) {
      if (attempt >= 3) throw new Error(`${url}: ${String(error)}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

/** A lower-case tag slug for the admins' search chips (≤ 40 characters, cut at a word). */
function tagOf(title: string): string | null {
  let slug = title
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  while (slug.length > 40) slug = slug.slice(0, slug.lastIndexOf('-'));
  return libraryTagSchema.safeParse(slug).success ? slug : null;
}

// --- QuranEnc --------------------------------------------------------------------------------------------------------

const QURAN_KEYS: Record<Lang, string> = {
  en: 'english_saheeh',
  hi: 'hindi_omari',
  ur: 'urdu_junagarhi',
  te: 'telugu_muhammad',
};

/**
 * Whole surahs and single ayat imported as `ayah` (references only — the text comes from QuranEnc). Kept small on
 * purpose (owner, 20 Dec 2026: "30 to 50 ayat are enough", DECISIONS #214): 40 ayat, all from the earlier selection.
 */
const AYAH_SELECTION: { sura: number; from?: number; to?: number; tags: string[] }[] = [
  { sura: 1, tags: ['al-fatiha'] },
  { sura: 2, from: 255, to: 255, tags: ['ayat-al-kursi', 'protection'] },
  { sura: 2, from: 285, to: 286, tags: ['al-baqarah', 'night'] },
  ...[103, 108, 109, 110, 112, 113, 114].map((sura) => ({ sura, tags: ['juz-amma'] })),
];

/**
 * How many hadith the library keeps (owner, 20 Dec 2026: "30 to 50 popular hadith", DECISIONS #214). Chosen by rule,
 * not by hand: translated into all four languages, "Agreed upon" (al-Bukhari and Muslim) first, shortest first —
 * short hadith suit a daily post.
 */
const HADITH_MAX = 50;

/**
 * Quranic supplications imported as `dua` (consecutive ayat become one entry). `category` suggests the entry for that
 * kind of dua request; the reviewer confirms or changes it.
 */
const QURAN_DUAS: { sura: number; from: number; to: number; category: 'illness' | 'inteqal' | 'other' }[] = [
  { sura: 21, from: 83, to: 83, category: 'illness' },
  { sura: 26, from: 80, to: 80, category: 'illness' },
  { sura: 2, from: 156, to: 156, category: 'inteqal' },
  { sura: 59, from: 10, to: 10, category: 'inteqal' },
  { sura: 71, from: 28, to: 28, category: 'inteqal' },
  { sura: 14, from: 41, to: 41, category: 'inteqal' },
  { sura: 17, from: 24, to: 24, category: 'inteqal' },
  { sura: 2, from: 127, to: 127, category: 'other' },
  { sura: 2, from: 201, to: 201, category: 'other' },
  { sura: 2, from: 250, to: 250, category: 'other' },
  { sura: 2, from: 286, to: 286, category: 'other' },
  { sura: 3, from: 8, to: 8, category: 'other' },
  { sura: 3, from: 147, to: 147, category: 'other' },
  { sura: 3, from: 193, to: 193, category: 'other' },
  { sura: 7, from: 23, to: 23, category: 'other' },
  { sura: 14, from: 40, to: 40, category: 'other' },
  { sura: 18, from: 10, to: 10, category: 'other' },
  { sura: 20, from: 25, to: 28, category: 'other' },
  { sura: 20, from: 114, to: 114, category: 'other' },
  { sura: 21, from: 87, to: 87, category: 'other' },
  { sura: 23, from: 118, to: 118, category: 'other' },
  { sura: 25, from: 74, to: 74, category: 'other' },
  { sura: 27, from: 19, to: 19, category: 'other' },
  { sura: 66, from: 8, to: 8, category: 'other' },
];

interface Ayah {
  arabic: string;
  translation: Partial<Record<Lang, string>>;
}

async function quranVersions(): Promise<Record<Lang, string>> {
  const versions: Record<Lang, string> = { en: '', hi: '', ur: '', te: '' };
  for (const lang of LANGS) {
    const found = list(record(await getJson(`https://quranenc.com/api/v1/translations/list/${lang}`))['translations'])
      .map(record)
      .find((entry) => entry['key'] === QURAN_KEYS[lang]);
    if (!found) throw new Error(`QuranEnc: translation ${QURAN_KEYS[lang]} not listed`);
    versions[lang] = str(found['version']);
  }
  return versions;
}

const suraCache = new Map<number, Map<number, Ayah>>();
/** Every ayah of a surah: Arabic (from the English call) + the four translations, footnote markers left out. */
async function sura(number: number): Promise<Map<number, Ayah>> {
  const cached = suraCache.get(number);
  if (cached) return cached;
  const ayat = new Map<number, Ayah>();
  for (const lang of LANGS) {
    const url = `https://quranenc.com/api/v1/translation/sura/${QURAN_KEYS[lang]}/${String(number)}`;
    for (const row of list(record(await getJson(url))['result']).map(record)) {
      const aya = Number(str(row['aya']));
      const entry = ayat.get(aya) ?? { arabic: str(row['arabic_text']), translation: {} };
      entry.translation[lang] = stripFootnoteMarks(str(row['translation']));
      ayat.set(aya, entry);
    }
  }
  suraCache.set(number, ayat);
  return ayat;
}

/** QuranEnc's own footnote markers ("[1]") point at footnotes the library does not carry; the text is otherwise kept. */
function stripFootnoteMarks(text: string): string {
  return text
    .replace(/\[\d+\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

// --- HadeethEnc ------------------------------------------------------------------------------------------------------

const HADEETH = 'https://hadeethenc.com/api/v1';
/** HadeethEnc categories → library kind (any other category = hadith). Ids from /categories/list (16 Dec 2026). */
const DHIKR_CATEGORIES = new Map<string, ('morning' | 'evening' | 'after_salah')[]>([
  ['301', ['morning', 'evening']],
  ['302', []],
  ['303', []],
  ['305', []],
  ['306', []],
  ['307', []],
  ['308', []],
]);
const DUA_CATEGORIES = new Map<string, 'illness' | 'other'>([
  ['313', 'other'],
  ['211', 'illness'],
  ['612', 'illness'],
]);

// --- build -----------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown> & { kind: string; reference: string };
const problems: string[] = [];

function keep(rows: Row[], row: Row): void {
  const parsed = libraryImportRowSchema.safeParse(row);
  if (parsed.success) rows.push(row);
  else
    problems.push(
      `${row.kind} ${row.reference}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`,
    );
}

async function buildQuran(): Promise<{ ayat: Row[]; duas: Row[]; versions: Record<Lang, string> }> {
  const versions = await quranVersions();
  const source = `QuranEnc.com (en saheeh ${versions.en}, hi omari ${versions.hi}, ur junagarhi ${versions.ur}, te muhammad ${versions.te})`;
  const license =
    'Republished unmodified, credited, version noted, no ads — QuranEnc.com terms (quranenc.com/en/home/api)';
  const ayat: Row[] = [];
  for (const pick of AYAH_SELECTION) {
    const all = await sura(pick.sura);
    for (const [aya, entry] of all) {
      if ((pick.from !== undefined && aya < pick.from) || (pick.to !== undefined && aya > pick.to)) continue;
      keep(ayat, {
        kind: 'ayah',
        arabic: entry.arabic,
        translation: entry.translation,
        reference: `Quran ${String(pick.sura)}:${String(aya)}`,
        source_name: source,
        source_license: license,
        tags: pick.tags,
      });
    }
  }
  const duas: Row[] = [];
  for (const dua of QURAN_DUAS) {
    const all = await sura(dua.sura);
    const parts = Array.from({ length: dua.to - dua.from + 1 }, (_, index) => all.get(dua.from + index));
    if (parts.some((part) => !part)) {
      problems.push(`dua Quran ${String(dua.sura)}:${String(dua.from)}: ayah missing`);
      continue;
    }
    const join = (pick: (part: Ayah) => string | undefined) => {
      const texts = parts.map((part) => (part ? pick(part) : undefined));
      return texts.every((text) => text) ? texts.join('\n') : undefined;
    };
    const translation: Partial<Record<Lang, string>> = {};
    for (const lang of LANGS) {
      const text = join((part) => part.translation[lang]);
      if (text) translation[lang] = text;
    }
    keep(duas, {
      kind: 'dua',
      arabic: join((part) => part.arabic) ?? '',
      translation,
      reference: `Quran ${String(dua.sura)}:${dua.from === dua.to ? String(dua.from) : `${String(dua.from)}-${String(dua.to)}`}`,
      source_name: source,
      source_license: license,
      tags: ['quran', 'dua'],
      dua_category: dua.category,
    });
  }
  return { ayat, duas, versions };
}

async function buildHadeeth(): Promise<{ hadith: Row[]; duas: Row[]; dhikr: Row[]; ids: number }> {
  const titles = new Map(
    list(await getJson(`${HADEETH}/categories/list/?language=en`))
      .map(record)
      .map((category) => [str(category['id']), str(category['title'])] as const),
  );
  // Every hadith that has a Telugu translation (the smallest of our four languages), found through the root categories.
  const ids = new Set<string>();
  for (const root of list(await getJson(`${HADEETH}/categories/roots/?language=te`)).map(record)) {
    for (let page = 1; ; page += 1) {
      const body = record(
        await getJson(
          `${HADEETH}/hadeeths/list/?language=te&category_id=${str(root['id'])}&page=${String(page)}&per_page=100`,
        ),
      );
      for (const item of list(body['data']).map(record)) ids.add(str(item['id']));
      const meta = record(body['meta']);
      if (Number(str(meta['current_page'])) >= Number(str(meta['last_page'])) || list(body['data']).length === 0) break;
    }
  }
  const license =
    'Unmodified, credited, free and ad-free — HadeethEnc.com API terms (documenter.getpostman.com/view/5211979/TVev3j7q)';
  const hadith: Row[] = [];
  const duas: Row[] = [];
  const dhikr: Row[] = [];
  for (const id of [...ids].sort((a, b) => Number(a) - Number(b))) {
    const byLang = new Map<Lang, Record<string, unknown>>();
    for (const lang of LANGS) {
      try {
        byLang.set(lang, record(await getJson(`${HADEETH}/hadeeths/one/?language=${lang}&id=${id}`)));
      } catch {
        // not translated into this language
      }
    }
    const en = byLang.get('en');
    if (!en || !str(en['hadeeth'])) {
      problems.push(`hadith ${id}: no English translation`);
      continue;
    }
    const translation: Partial<Record<Lang, string>> = {};
    for (const [lang, body] of byLang) {
      const text = str(body['hadeeth']);
      if (text && str(body['id']) === id) translation[lang] = text;
    }
    const categories = list(en['categories']).map(str);
    const dhikrHit = categories.find((category) => DHIKR_CATEGORIES.has(category));
    const duaHit = categories.find((category) => DUA_CATEGORIES.has(category));
    const tags = [
      ...new Set(
        categories.map((category) => tagOf(titles.get(category) ?? '')).filter((tag): tag is string => tag !== null),
      ),
    ].slice(0, 20);
    const grade = [str(en['attribution']), str(en['grade'])].filter(Boolean).join(' · ');
    const base = {
      arabic: str(en['hadeeth_ar']),
      translation,
      reference: `HadeethEnc #${id}${grade ? ` · ${grade}` : ''}`.slice(0, 200),
      source_name: `HadeethEnc.com — Encyclopedia of Translated Prophetic Hadiths (${TODAY})`,
      source_license: license,
      tags,
    };
    if (dhikrHit) {
      const occasions = DHIKR_CATEGORIES.get(dhikrHit) ?? [];
      keep(dhikr, { kind: 'dhikr', ...base, ...(occasions.length > 0 ? { occasions } : {}) });
    } else if (duaHit) keep(duas, { kind: 'dua', ...base, dua_category: DUA_CATEGORIES.get(duaHit) });
    else keep(hadith, { kind: 'hadith', ...base });
  }
  const everyLanguage = (row: Row) => LANGS.every((lang) => Boolean(record(row['translation'])[lang]));
  const agreed = (row: Row) => (str(row['reference']).includes('Agreed upon') ? 0 : 1);
  const idOfRow = (row: Row) => Number(/#(\d+)/.exec(str(row['reference']))?.[1] ?? '0');
  const chosen = hadith
    .filter(everyLanguage)
    .sort(
      (a, b) => agreed(a) - agreed(b) || str(a['arabic']).length - str(b['arabic']).length || idOfRow(a) - idOfRow(b),
    )
    .slice(0, HADITH_MAX)
    .sort((a, b) => idOfRow(a) - idOfRow(b));
  return { hadith: chosen, duas, dhikr, ids: ids.size };
}

function writeFiles(name: string, rows: Row[]): string[] {
  const files: string[] = [];
  for (let start = 0, part = 1; start < rows.length; start += LIBRARY_IMPORT_MAX_ENTRIES, part += 1) {
    const chunk = rows.slice(start, start + LIBRARY_IMPORT_MAX_ENTRIES);
    const file = rows.length > LIBRARY_IMPORT_MAX_ENTRIES ? `${name}-${String(part)}.json` : `${name}.json`;
    writeFileSync(
      join(OUT, file),
      `${JSON.stringify({ format: LIBRARY_IMPORT_FORMAT, version: 1, entries: chunk }, null, 2)}\n`,
    );
    files.push(`${file} — ${String(chunk.length)} entries`);
  }
  return files;
}

mkdirSync(OUT, { recursive: true });
// Files of an earlier, larger run (quran-ayat-2.json…) must not linger: the generated JSON is written anew.
for (const file of readdirSync(OUT)) if (file.endsWith('.json')) rmSync(join(OUT, file));
const quran = await buildQuran();
const hadeeth = await buildHadeeth();
const written = [
  ...writeFiles('quran-ayat', quran.ayat),
  ...writeFiles('quran-duas', quran.duas),
  ...writeFiles('hadith', hadeeth.hadith),
  ...writeFiles('hadith-duas', hadeeth.duas),
  ...writeFiles('hadith-adhkar', hadeeth.dhikr),
];
const coverage = (rows: Row[]) =>
  LANGS.map((lang) => `${lang} ${String(rows.filter((row) => record(row['translation'])[lang]).length)}`).join(', ');
writeFileSync(
  join(OUT, 'REPORT.md'),
  [
    `# Library fetch report (${TODAY})`,
    '',
    'Generated by `node scripts/library-fetch.ts` — do not edit the JSON files by hand (DECISIONS #196).',
    '',
    `QuranEnc versions: en english_saheeh ${quran.versions.en}, hi hindi_omari ${quran.versions.hi}, ur urdu_junagarhi ${quran.versions.ur}, te telugu_muhammad ${quran.versions.te}.`,
    `HadeethEnc: ${String(hadeeth.ids)} hadith with a Telugu translation found.`,
    '',
    '## Files',
    '',
    ...written.map((line) => `- ${line}`),
    '',
    '## Translations present',
    '',
    `- ayat: ${coverage(quran.ayat)}`,
    `- Quranic duas: ${coverage(quran.duas)}`,
    `- hadith: ${coverage(hadeeth.hadith)}`,
    `- hadith duas: ${coverage(hadeeth.duas)}`,
    `- adhkar: ${coverage(hadeeth.dhikr)}`,
    '',
    `## Left out (${String(problems.length)})`,
    '',
    ...(problems.length > 0 ? problems.map((line) => `- ${line}`) : ['None.']),
    '',
  ].join('\n'),
);
process.stdout.write(`${written.join('\n')}\n${String(problems.length)} left out — see content/library/REPORT.md\n`);
