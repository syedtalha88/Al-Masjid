// `pnpm android:apk` / `pnpm android:bundle` (PHASE_09 T9.7, DECISIONS #237): builds the Android app inside Google's own
// Bubblewrap image, so no Android tool is installed on this PC. Settings: `packages/shared/src/android.ts`.
//   apk             a debug app (signed with a throwaway key) to look at; never for people
//   bundle          the file for Google Play, NOT signed: the owner signs it on their PC (owner/GOOGLE_PLAY.md, step 4)
//   … --staging     the app opens the staging site: for the internal test track before production exists
// Output: `android/out/` (git-ignored). The container sees only the project file, the public icons and its output folder;
// no key or password ever enters it. The first run downloads the Android SDK parts and Gradle (kept in two volumes);
// building accepts Google's Android SDK licence, as Bubblewrap itself does.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANDROID_APP, twaManifest } from '../../packages/shared/src/android.ts';
import { ICON_FILES } from '../../packages/shared/src/pwa.ts';

/** Bubblewrap CLI 1.28.1 (1 Dec 2026): target SDK 36, android-browser-helper 2.8.0, AGP 8.9.1, Gradle 8.11.1, JDK 17. */
const IMAGE =
  'ghcr.io/googlechromelabs/bubblewrap@sha256:4f13088b669aae52bf67636d4e766bb6096ea3ba973efffae996984714056266';

const root = fileURLToPath(new URL('../..', import.meta.url));
const kind = process.argv[2];
const environment = process.argv.includes('--staging') ? 'staging' : 'production';
if (kind !== 'apk' && kind !== 'bundle') {
  process.stderr.write('usage: node scripts/android/build.ts <apk|bundle> [--staging]\n');
  process.exit(2);
}
if (kind === 'bundle' && !ANDROID_APP.packageIdConfirmed) {
  process.stderr.write(
    `android: the package name "${ANDROID_APP.packageId}" is provisional and can never be changed after the first upload. ` +
      'The owner confirms it first (DECISIONS #238, O98), then set packageIdConfirmed in packages/shared/src/android.ts.\n',
  );
  process.exit(1);
}

const out = join(root, 'android', 'out');
const input = join(out, 'input');
rmSync(input, { recursive: true, force: true });
mkdirSync(join(input, 'icons'), { recursive: true });
writeFileSync(join(input, 'twa-manifest.json'), JSON.stringify(twaManifest(environment), null, 2));
for (const icon of [ICON_FILES.any192, ICON_FILES.any512, ICON_FILES.maskable512, ICON_FILES.badge]) {
  copyFileSync(join(root, 'apps/app/public', icon), join(input, 'icons', basename(icon)));
}

const name = `masjid-connect-${environment}-${String(ANDROID_APP.versionCode)}`;
const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--memory=3g',
    '--security-opt=no-new-privileges',
    '-v',
    `${input}:/input:ro`,
    '-v',
    `${join(root, 'android/container')}:/scripts:ro`,
    '-v',
    `${out}:/out`,
    '-v',
    'mc-android-sdk:/sdk',
    '-v',
    'mc-android-gradle:/root/.gradle',
    '--entrypoint',
    'bash',
    IMAGE,
    '/scripts/build.sh',
    kind,
    name,
  ],
  { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' } },
);
if (result.error) process.stderr.write(`android: ${result.error.message} — is Docker running?\n`);
process.exit(result.status ?? 1);
