// Free text an admin writes and followers read never names a payee: followers pay only the masjid's change-locked UPI
// details (04 R1, DECISIONS #160).
import { mentionsPaymentAddress } from '@mc/domain/upi';

import { StateError } from '../effects.ts';

/**
 * Refuses text that names a UPI ID or a `upi:` link. Every field a masjid writes and followers can read goes through
 * this, in the function that publishing and editing share.
 *
 * @param texts - the fields as typed; absent ones are skipped.
 * @throws StateError PAYMENT_DETAILS_IN_TEXT.
 */
export function refusePaymentDetails(...texts: readonly (string | undefined)[]): void {
  if (texts.some((text) => text !== undefined && mentionsPaymentAddress(text))) {
    throw new StateError('PAYMENT_DETAILS_IN_TEXT');
  }
}
