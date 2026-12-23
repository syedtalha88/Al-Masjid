// `pnpm android:project` — writes `android/twa-manifest.json` from `packages/shared/src/android.ts` (PHASE_09 T9.7,
// DECISIONS #237). A unit test compares the two, so the committed file is never out of date.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { twaManifest } from '../../packages/shared/src/android.ts';

const target = fileURLToPath(new URL('../../android/twa-manifest.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(twaManifest(), null, 2)}\n`);
process.stdout.write(`android: wrote ${target}\n`);
