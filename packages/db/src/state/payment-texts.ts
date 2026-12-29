// Texts stored before `refusePaymentDetails` existed, or before it knew a handle, were never checked (F121). This looks
// at everything followers can read and names the places; a person puts them right in the app. Read-only.
import { mentionsPaymentAddress } from '@mc/domain/upi';
import type { Document } from 'mongodb';
import { UUID } from 'mongodb';

import type { DbHandle } from '../client.ts';
import type { ViewName } from '../collections.ts';
import { StateError } from '../effects.ts';
import type { Scope } from '../scope.ts';
import { idText } from '../values.ts';

/** What followers read, except the library: its texts are imported by the owner, not written by a masjid. */
const VIEWS = [
  'v_pub_masjids',
  'v_pub_items',
  'v_pub_special_timings',
  'v_pub_chanda_weeks',
  'v_pub_payment_profiles',
  'v_pub_templates',
  'v_pub_settings',
  'v_pub_ruqyah',
  'v_pub_contacts',
  'v_pub_beneficiaries',
] as const satisfies readonly ViewName[];

/** Fields that are no text of a person: the approved UPI ID itself, file names, codes. */
const NOT_TEXT = /^(?:vpa|key|.*_(?:key|code|url|id|hash|thumbhash))$/;

export interface PaymentText {
  readonly view: (typeof VIEWS)[number];
  readonly id: string;
  /** The masjid it belongs to; absent for texts of the whole app. */
  readonly masjidId?: string;
  /** Where in the document, e.g. `body` or `details.note`. Never the text itself. */
  readonly fields: readonly string[];
}

/** Every text in `value` with its place. */
function* textsOf(value: unknown, place = ''): Generator<readonly [string, string]> {
  if (typeof value === 'string') yield [place, value];
  else if (Array.isArray(value))
    for (const [index, entry] of value.entries()) yield* textsOf(entry, `${place}.${String(index)}`);
  else if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [name, entry] of Object.entries(value)) {
      if (!NOT_TEXT.test(name)) yield* textsOf(entry, place ? `${place}.${name}` : name);
    }
  }
}

function placesOf(doc: Document): string[] {
  const texts = [...textsOf(doc)];
  const alone = texts.filter(([, text]) => mentionsPaymentAddress(text)).map(([place]) => place);
  if (alone.length > 0) return alone;
  // As `refusePaymentDetails`: a push shows the title right above the text.
  const together = texts.filter(([place]) => place === 'title' || place === 'body').map(([, text]) => text);
  return mentionsPaymentAddress(together.join('\n')) ? ['title + body'] : [];
}

/**
 * Finds the texts followers can read today that name a UPI ID, a bank account or a payment link.
 *
 * @param scope - the system scope (a script; needs only the right to read the public views).
 * @returns how many documents were read, and each hit without its text.
 * @throws StateError FORBIDDEN unless the system.
 */
export async function findPaymentTexts(
  handle: DbHandle,
  scope: Scope,
): Promise<{ readonly checked: number; readonly found: readonly PaymentText[] }> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const found: PaymentText[] = [];
  let checked = 0;
  for (const view of VIEWS) {
    for await (const doc of db.collection(view).find({})) {
      checked += 1;
      const fields = placesOf(doc);
      if (fields.length === 0) continue;
      const id: unknown = doc._id;
      const masjidId: unknown = view === 'v_pub_masjids' ? id : doc['masjid_id'];
      found.push({
        view,
        id: id instanceof UUID ? idText(id) : String(id),
        ...(masjidId instanceof UUID ? { masjidId: idText(masjidId) } : {}),
        fields,
      });
    }
  }
  return { checked, found };
}
