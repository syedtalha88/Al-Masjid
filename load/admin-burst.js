// (c) Admin write burst: many masjids save timings, publish and change their profile in the same half minute, as after
// Fajr on the first day of Ramadan. Every write is a MongoDB transaction with an audit entry and a version bump.
//   WRITES=400 DURATION=30 (seconds)
/* global __VU */
import { ADMINS, moveVersion, publishNotice, saveTimings } from './lib/admin.js';
import { weighted } from './lib/phone.js';
import { COMMON, LIMITS, size } from './lib/target.js';

const DURATION = size('DURATION', 30);
const ADMINS_AT_ONCE = 100;
const PER_SECOND = Math.ceil(size('WRITES', 400) / DURATION);

export const options = {
  ...COMMON,
  thresholds: { http_req_failed: LIMITS.http_req_failed, dropped_iterations: LIMITS.dropped_iterations },
  scenarios: {
    admins: {
      executor: 'constant-arrival-rate',
      rate: PER_SECOND,
      duration: `${DURATION}s`,
      preAllocatedVUs: Math.max(20, PER_SECOND * 2),
      maxVUs: ADMINS_AT_ONCE,
    },
  },
};

// Not the admins of the big masjids: their notices would each send thousands of pushes, which (d) measures.
const ORDINARY = ADMINS.filter((admin) => !admin.big);
let turn = 0;

export default function write() {
  // Each virtual user walks its own admins, so two never save the same timings at once (that is a correct 412).
  const mine = ORDINARY.filter((admin) => admin.n % ADMINS_AT_ONCE === __VU % ADMINS_AT_ONCE);
  const admin = mine[turn % mine.length];
  turn += 1;
  weighted([
    [4, () => saveTimings(admin)],
    [4, () => publishNotice(admin, true)],
    [2, () => moveVersion(admin)],
  ]);
}
