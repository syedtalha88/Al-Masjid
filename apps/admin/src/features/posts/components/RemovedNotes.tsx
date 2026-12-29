import { useLocale, useTranslation } from '@mc/i18n/react';
import type { RemovedEntry } from '@mc/shared/contracts';
import { Tag } from '@mc/ui/components';

import { categoryKey } from '../lib/category.ts';

/** Ruqyah entries or contacts moderation removed (DECISIONS #270): when and why; nothing can be done about them here. */
export function RemovedNotes({ removed }: { readonly removed: readonly RemovedEntry[] }) {
  const { t } = useTranslation('admin');
  const { format } = useLocale();
  if (removed.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" data-removed-notes>
      {removed.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-col items-start gap-1 rounded-md bg-danger-bg p-3 type-footnote text-text"
        >
          <span className="flex flex-wrap items-center gap-2">
            <Tag tone="danger">{t('posts.status.removed')}</Tag>
            <span className="text-text-secondary">{format.relative(new Date(entry.removedAt), new Date())}</span>
          </span>
          <span>{t('posts.removedReason', { reason: t(categoryKey(entry.reason)) })}</span>
        </li>
      ))}
    </ul>
  );
}
