import { MODERATION_CATEGORIES } from '@mc/shared/compliance';
import { describe, expect, it } from 'vitest';

import { restoreNeedsLegalWarning } from '../lib/restore.ts';

// F77 (security review 180 L4, DECISIONS entry 191): only a post removed for a legal order is restored behind a warning.
describe('restoreNeedsLegalWarning', () => {
  it('is true for a legal-order removal only', () => {
    expect(restoreNeedsLegalWarning('legal_order')).toBe(true);
    for (const category of MODERATION_CATEGORIES.filter((value) => value !== 'legal_order')) {
      expect(restoreNeedsLegalWarning(category)).toBe(false);
    }
    expect(restoreNeedsLegalWarning(undefined)).toBe(false);
    expect(restoreNeedsLegalWarning(null)).toBe(false);
  });
});
