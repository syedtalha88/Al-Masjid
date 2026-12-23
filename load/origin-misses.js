// (e) Origin capacity: only requests no cache could answer, spread evenly over all masjids, straight at the origin.
// Also the steady background of the resilience tests (f).
//   RATE=50 (requests a second) DURATION=120 (seconds)
import { anyMasjid, bundle, feed, item, versions, weighted } from './lib/phone.js';
import { COMMON, LIMITS, size } from './lib/target.js';

const RATE = size('RATE', 50);

export const options = {
  ...COMMON,
  thresholds: LIMITS,
  scenarios: {
    phones: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      duration: `${size('DURATION', 120)}s`,
      preAllocatedVUs: Math.max(20, RATE),
      maxVUs: Math.max(100, RATE * 6),
    },
  },
};

export default function miss() {
  const masjid = anyMasjid();
  weighted([
    [30, () => versions(Array.from({ length: 5 }, anyMasjid))],
    [30, () => bundle(masjid)],
    [30, () => feed(masjid)],
    [10, () => item(masjid)],
  ]);
}
