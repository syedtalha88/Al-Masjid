// The formats of our ids, in a file of their own: the admin app reads one at its start (an alert's masjid, F123), and an
// import from `public.ts` would put all contracts of the musalli app into its first load (zod/mini like there).
import * as z from 'zod/mini';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A canonical lower-case UUID v4 (all ids the public API sends or accepts). */
export const uuidText = z.string().check(z.regex(UUID_V4, { error: 'must be a lower-case UUID v4' }));
/** `items.public_id` (12 URL-safe characters — used in URLs and push). */
export const publicIdText = z.string().check(z.regex(/^[A-Za-z0-9_-]{12}$/, { error: 'must be an item public id' }));
