// What a phone asks the public API for (03 §3), as single requests. k6 JavaScript, not Node.
/* global open */
import { SharedArray } from 'k6/data';
import http from 'k6/http';

import { APP_ORIGIN, clientAddress } from './target.js';

// Written by `scripts/load/seed.ts`. The most followed masjids come first.
export const MASJIDS = new SharedArray('masjids', () => JSON.parse(open('/data/targets.json')).masjids);

const API = `${APP_ORIGIN}/api/v1`;
const ADDRESSES = 5000;

/** The last version this virtual user saw of each masjid, as a phone keeps it. */
const known = new Map();
const versionOf = (masjid) => known.get(masjid.id) || masjid.v;

const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** A masjid, the popular ones far more often: a fifth of them gets about three fifths of the requests. */
export const popularMasjid = () => MASJIDS[Math.floor(MASJIDS.length * Math.random() ** 3)];
/** Any masjid, all equally often: nearly every answer is one the origin has not just given. */
export const anyMasjid = () => pick(MASJIDS);

function get(name, path, responseType = 'none') {
  return http.get(`${API}${path}`, {
    headers: { 'CF-Connecting-IP': clientAddress(Math.floor(Math.random() * ADDRESSES)) },
    tags: { name, kind: 'read' },
    responseType,
  });
}

/** Asks for the versions of `masjids` and remembers them. */
export function versions(masjids) {
  const ids = [...new Set(masjids.map((masjid) => masjid.id))].sort();
  const response = get('versions', `/masjids/versions?ids=${ids.join(',')}`, 'text');
  if (response.status !== 200) return;
  for (const [id, entry] of Object.entries(response.json())) known.set(id, entry.v);
}

export const bundle = (masjid) => get('bundle', `/masjids/${masjid.id}/bundle?v=${versionOf(masjid)}`);
const audience = () => (Math.random() < 0.5 ? 'brothers' : 'sisters');
export const feed = (masjid) => get('feed', `/masjids/${masjid.id}/feed?v=${versionOf(masjid)}&aud=${audience()}`);
export const item = (masjid) =>
  get('item', `/items/${pick(masjid.items)}?v=${versionOf(masjid)}&aud=${pick(['brothers', 'sisters'])}`);
export const ruqyah = (masjid) => get('ruqyah', `/masjids/${masjid.id}/ruqyah?v=${versionOf(masjid)}`);
export const needy = (masjid) => get('needy', `/masjids/${masjid.id}/beneficiaries?v=${versionOf(masjid)}`);
export const resolve = (masjid) => get('resolve', `/masjids/resolve/${masjid.code}`);
export const config = () => get('config', '/config');

/** Runs one of `choices` ([weight, action] pairs), by weight. */
export function weighted(choices) {
  const total = choices.reduce((sum, [weight]) => sum + weight, 0);
  let left = Math.random() * total;
  for (const [weight, action] of choices) {
    left -= weight;
    if (left < 0) {
      action();
      return;
    }
  }
}
