// What a masjid admin's phone sends (03 §4): each admin has one masjid and one session. k6 JavaScript, not Node.
/* global open */
import { SharedArray } from 'k6/data';
import http from 'k6/http';

import { ADMIN_ORIGIN, clientAddress } from './target.js';

/** The admins of the big masjids first (`big: true`), then ordinary ones. Written by `scripts/load/seed.ts`. */
export const ADMINS = new SharedArray('admins', () => JSON.parse(open('/data/targets.json')).admins);

function send(admin, method, name, path, body, headers = {}) {
  return http.request(
    method,
    `${ADMIN_ORIGIN}/api/admin/masjids/${admin.masjidId}${path}`,
    body === null ? null : JSON.stringify(body),
    {
      headers: {
        'CF-Connecting-IP': clientAddress(100_000 + admin.n),
        'Content-Type': 'application/json',
        Cookie: `__Host-mc_sess=${admin.session}`,
        Origin: ADMIN_ORIGIN,
        'X-MC-CSRF': '1',
        ...headers,
      },
      tags: { name, kind: method === 'GET' ? 'admin-read' : 'write' },
      responseType: 'text',
    },
  );
}

/** Publishes a notice; with `notify`, its followers get a push. */
export const publishNotice = (admin, notify) =>
  send(admin, 'POST', 'notice', '/items/announcement', {
    content: { kind: 'text', title: 'Test load notice', body: 'Sample text for a load test.', locale: 'en' },
    category: 'general',
    isImportant: false,
    notify,
  });

/** Opens the timings and saves them unchanged: what moving one prayer costs. */
export function saveTimings(admin) {
  const opened = send(admin, 'GET', 'open timings', '/timings', null);
  if (opened.status !== 200) return opened;
  const { timings, rev } = opened.json();
  return send(admin, 'PUT', 'timings', '/timings', { ...timings, notify: false }, { 'If-Match': `"${rev}"` });
}

/** Changes the Hijri offset: the smallest write that moves a masjid's version. */
export const moveVersion = (admin) =>
  send(admin, 'PATCH', 'profile', '', { hijriOffset: Math.floor(Math.random() * 3) - 1 });
