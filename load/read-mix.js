// (a) Read mix: phones that open the app, while a few masjids publish. There is no CDN in front of the local stack, so
// every one of these requests reaches the origin; in production most are answered by Cloudflare.
//   RATE=300 (requests a second) DURATION=180 (seconds) WRITES_PER_MINUTE=30
import { ADMINS, moveVersion } from './lib/admin.js';
import { bundle, config, feed, item, needy, popularMasjid, resolve, ruqyah, versions, weighted } from './lib/phone.js';
import { COMMON, LIMITS, size } from './lib/target.js';

const RATE = size('RATE', 300);
const DURATION = `${size('DURATION', 180)}s`;

export const options = {
  ...COMMON,
  thresholds: LIMITS,
  scenarios: {
    phones: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      duration: DURATION,
      preAllocatedVUs: Math.max(20, Math.ceil(RATE / 3)),
      maxVUs: Math.max(40, RATE),
    },
    admins: {
      executor: 'constant-arrival-rate',
      exec: 'publish',
      rate: size('WRITES_PER_MINUTE', 30),
      timeUnit: '1m',
      duration: DURATION,
      preAllocatedVUs: 5,
    },
  },
};

export default function phone() {
  const masjid = popularMasjid();
  weighted([
    [48, () => versions(Array.from({ length: 1 + Math.floor(Math.random() * 5) }, popularMasjid))],
    [20, () => feed(masjid)],
    [15, () => bundle(masjid)],
    [9, () => item(masjid)],
    [3, () => config()],
    [2, () => resolve(masjid)],
    [2, () => ruqyah(masjid)],
    [1, () => needy(masjid)],
  ]);
}

export function publish() {
  moveVersion(ADMINS[Math.floor(Math.random() * ADMINS.length)]);
}
