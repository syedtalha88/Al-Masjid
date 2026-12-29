// The words for a moderation category (`MODERATION_CATEGORIES`), the same wherever a removal is shown or made.
import type { ModerationCategory } from '@mc/shared/compliance';

/** Label keys in the `admin` namespace. */
export const CATEGORY_KEY = {
  misleading: 'posts.category.misleading',
  hateful: 'posts.category.hateful',
  off_topic: 'posts.category.off_topic',
  fraud: 'posts.category.fraud',
  private_info: 'posts.category.private_info',
  copyright: 'posts.category.copyright',
  other: 'posts.category.other',
  legal_order: 'posts.category.legal_order',
} as const satisfies Readonly<Record<ModerationCategory, string>>;

const isCategory = (value: string): value is ModerationCategory => Object.hasOwn(CATEGORY_KEY, value);

/** The label key of a stored reason; an unknown value reads as "against the policy". */
export const categoryKey = (reason: string) => CATEGORY_KEY[isCategory(reason) ? reason : 'other'];
