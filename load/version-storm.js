// (b) Cache-miss storm: a masjid publishes, its followers get the push and open the app. Each asks for the versions,
// then the new bundle and feed; half open the post. Cloudflare would answer most of it; here everything is a miss.
//   FOLLOWERS=5000 WINDOW=60 (seconds in which they all open the app) BIG_MASJID=1 (which big masjid publishes)
import { ADMINS, publishNotice } from './lib/admin.js';
import { anyMasjid, bundle, feed, item, MASJIDS, versions } from './lib/phone.js';
import { COMMON, LIMITS, size } from './lib/target.js';

const FOLLOWERS = size('FOLLOWERS', 5000);
const WINDOW = size('WINDOW', 60);
const PER_SECOND = Math.ceil(FOLLOWERS / WINDOW);
const PUBLISHER = ADMINS[size('BIG_MASJID', 1) - 1];
const MASJID = MASJIDS.find((entry) => entry.id === PUBLISHER.masjidId);

export const options = {
  ...COMMON,
  thresholds: LIMITS,
  scenarios: {
    followers: {
      executor: 'constant-arrival-rate',
      rate: PER_SECOND,
      duration: `${WINDOW}s`,
      preAllocatedVUs: Math.max(20, PER_SECOND),
      maxVUs: Math.max(100, PER_SECOND * 5),
    },
  },
};

export function setup() {
  const published = publishNotice(PUBLISHER, true);
  if (published.status !== 201) throw new Error(`the notice was not published: ${published.status} ${published.body}`);
}

export default function follower() {
  versions([MASJID, ...Array.from({ length: Math.floor(Math.random() * 3) }, anyMasjid)]);
  bundle(MASJID);
  feed(MASJID);
  if (Math.random() < 0.5) item(MASJID);
}
