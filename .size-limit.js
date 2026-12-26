// `pnpm size` — bundle budgets (01 §9), checked on the production builds of both PWAs (run their `build` first;
// CI builds before this step). Gzip, as the budgets are written. Entries come from each build's index.html, so
// hashed file names never need updating:
//   initial JS  = the entry script + every chunk it modulepreloads (what the browser must run to show `/`)
//   (three files per app: `vendor`, `base` and the entry — packages/ui/src/vite/chunks.ts)
//   initial CSS = the stylesheets index.html links
//   lazy chunks = every other JS file in dist/assets, each on its own (≤ 60 kB)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Musalli `/`: 175 kB — 01 §9 says 170 kB; the offline data layer (validated contracts, device store, persisted cache,
 * T2.3) needs +5.8 kB even after dropping the ICU parser and moving to Zod Mini (DECISIONS #92, owner rule "quality
 * over bundle size"); 176 kB since T2.4 (onboarding gate + shared-chunk split, +0.3 kB); 180 kB since T2.5 (follow routes + the follow flow's
 * success check make rolldown split Motion into two preloaded shared chunks: +~1 kB code, +~3 kB lost gzip context —
 * DECISIONS #94); 184 kB at T2.6 (Home); 182 kB since T2.7 —
 * the versions poller left the entry (F43, part 1); 181 kB since T2.9 — one module per glyph (F43, part 2); 184 kB since
 * T2.11 — the content screens share more of Motion and intl-messageformat, so rolldown splits them into more preloaded
 * chunks (+3.1 kB, mostly lost gzip context; owner 24 Oct 2026: "10–20 kB is fine, focus on quality" — DECISIONS #100);
 * 186 kB since T2.12 — the start-up sync of queued Settings changes / a queued "Clear all data" and the stored
 * Vibration choice (F16) run from the data layer in the entry (+1.1 kB — DECISIONS #101); 187 kB since T3.14 — Home's
 * "Adhkar after salah" card and its window (186.01 kB — DECISIONS #129); 188 kB since T4.2 — the push bridge (a tapped
 * notification opens its screen) and the soft-ask shell after the first follow (187.65 kB, +0.65 kB; the subscription
 * code itself, `lib/push.ts`, and the ask sheet stay lazy — DECISIONS #140); 189 kB since T5.8 — the needy-people list
 * call and its validated contract sit in the API client like every other endpoint (188.41 kB, +0.44 kB; the screen and
 * its pay sheet are lazy — DECISIONS #157, owner rule "quality over budgets"); 190 kB since Phase 07 — the Home Qibla
 * button in every build and the bayan contract's id / start-second checks (189.01 kB, +0.07 kB; the Qibla page is
 * lazy — DECISIONS #167); 195 kB since Phase 08 — the "…" Report menu on every post and masjid, removed-post handling,
 * the yearly legal re-acceptance check and the moderation fields in the public contracts (193.56 kB, +4.55 kB spread
 * over many small pieces; the report sheet, legal readers and grievance form are lazy — DECISIONS #180, owner rule
 * "quality over budgets"); 196 kB since T9.4 — focus management and the toast inside open sheets (195.35 kB, +0.8 kB —
 * DECISIONS #227); 190 kB since T9.3 — the same code in three well filled files instead of fourteen (188.1 kB — DECISIONS
 * #236).
 */
const APP_INITIAL_JS = '190 kB';
/**
 * Admin `/`: 220 kB (01 §9); 230 kB since the demo build — the login screen is in the entry and now also carries
 * e-mail login, "Continue with Google" and the self-registration link with their validated contracts (D5a–D5e, 228.76 kB,
 * +~16 kB since Phase 08's 212.7 kB). Owner rule "quality over budgets"; making the e-mail / Google sheets lazy is a
 * Phase 9 follow-up (DECISIONS #206). 231 kB since T9.8 — the quick-start guide shares glyphs with the entry, so rolldown
 * splits them into more small preloaded chunks (230.37 kB; the guide itself is lazy — DECISIONS #217). 232 kB with the "What's new" prompt (231.21 kB: +0.5 kB in the entry,
 * +0.3 kB from Pressable moving to its own preloaded chunk; the sheet is lazy — DECISIONS #218). 234 kB since T9.4 — focus management, also on the login
 * screens, and the toast inside open sheets (233.13 kB, +1.8 kB — DECISIONS #227). 204 kB since T9.3, inside the 220 kB of 01 §9
 * again: contracts the start does not use left out, invite / registration / undertaking / e-mail login lazy, three files instead
 * of 23 (201.4 kB — DECISIONS #236). 205 kB since F78 and F88 — the support number on Login, and noticing that the server failed
 * (204.5 kB — DECISIONS #259).
 */
const ADMIN_INITIAL_JS = '205 kB';
const INITIAL_CSS = '25 kB';
const LAZY_CHUNK = '60 kB';

const ASSET = /(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g;

/**
 * @param {'app' | 'admin'} app
 * @param {string} initialJsLimit
 * @returns {import('size-limit').SizeLimitConfig}
 */
function checks(app, initialJsLimit) {
  const dist = join('apps', app, 'dist');
  const indexHtml = join(dist, 'index.html');
  if (!existsSync(indexHtml)) {
    throw new Error(`size-limit: ${indexHtml} is missing — run \`pnpm --filter @mc/${app} build\` first.`);
  }
  const linked = [...readFileSync(indexHtml, 'utf8').matchAll(ASSET)].map((match) => match[1] ?? '');
  const initialJs = linked.filter((file) => file.endsWith('.js'));
  const initialCss = linked.filter((file) => file.endsWith('.css'));
  if (initialJs.length === 0) throw new Error(`size-limit: no entry script found in ${indexHtml}`);
  const lazy = readdirSync(join(dist, 'assets'))
    .filter((file) => file.endsWith('.js'))
    .map((file) => `assets/${file}`)
    .filter((file) => !initialJs.includes(file));

  return [
    { name: `${app}: initial JS`, path: initialJs.map((file) => join(dist, file)), limit: initialJsLimit, gzip: true },
    { name: `${app}: initial CSS`, path: initialCss.map((file) => join(dist, file)), limit: INITIAL_CSS, gzip: true },
    ...lazy.map((file) => ({
      // Keep the hash: each locale has its own `common-*` / `errors-*` catalogue chunk.
      name: `${app}: lazy ${file.replace(/^assets\//, '')}`,
      path: join(dist, file),
      limit: LAZY_CHUNK,
      gzip: true,
    })),
  ];
}

export default [...checks('app', APP_INITIAL_JS), ...checks('admin', ADMIN_INITIAL_JS)];
