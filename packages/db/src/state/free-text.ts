// Free text an admin writes and followers read never names a payee: followers pay only the masjid's change-locked UPI
// details (04 R1, DECISIONS #160).
import { mentionsPaymentAddress } from '@mc/domain/upi';

import { StateError } from '../effects.ts';

/**
 * Refuses text that names a UPI ID, a `upi:` link, an IFSC code or a payment link (DECISIONS #266). Every field a masjid writes and followers can read goes through
 * this, in the function that publishing and editing share. The fields are checked together, one per line, because a push
 * shows the title right above the text: "name@" and "ybl" read as one UPI ID there.
 *
 * @param texts - the fields as typed, in the order a reader sees them (title first); absent ones are skipped.
 * @throws StateError PAYMENT_DETAILS_IN_TEXT.
 */
export function refusePaymentDetails(...texts: readonly (string | undefined)[]): void {
  if (mentionsPaymentAddress(texts.filter((text) => text !== undefined).join('\n'))) {
    throw new StateError('PAYMENT_DETAILS_IN_TEXT');
  }
}
