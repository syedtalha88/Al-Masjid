// C5 restore (F77, security review 180 L4, DECISIONS entry 191): which restores need a warning first.

/**
 * Whether restoring a post needs the "removed for a legal order" warning before the ★ step-up.
 *
 * @param removedReason - the moderation category the post was removed with (absent for a post only hidden).
 * @returns true for a removal recorded against a legal order.
 */
export function restoreNeedsLegalWarning(removedReason: string | null | undefined): boolean {
  return removedReason === 'legal_order';
}
