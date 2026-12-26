import { useLocale, useTranslation } from '@mc/i18n/react';
import { slaProgress } from '@mc/shared/compliance';
import type { LegalOrderList } from '@mc/shared/contracts/legal-orders';
import { Button, FreeText, Tag, type Tone } from '@mc/ui/components';
import { useNavigator } from '@mc/ui/navigation';

export interface LegalOrderQueueCardProps {
  readonly order: LegalOrderList['orders'][number];
  readonly now: Date;
}

/**
 * A legal order whose 3-hour clock runs, in the queue of C5 (F106, DECISIONS #261): what it is and by when to act. The
 * work itself (status, document, log) stays on C7, where the button leads.
 */
export function LegalOrderQueueCard({ order, now }: LegalOrderQueueCardProps) {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  const navigator = useNavigator();
  const progress = slaProgress(new Date(order.receivedAt), new Date(order.dueAt), now);
  const dueTone: Tone = progress.overdue ? 'danger' : progress.red ? 'sun' : 'info';
  return (
    <article className="flex flex-col gap-3 rounded-md bg-surface p-4 shadow-e1" data-queue-legal={order.referenceNo}>
      <header className="flex flex-wrap items-center gap-2">
        <Tag tone="danger">{t('reports.legalOrder')}</Tag>
        <span data-due>
          <Tag tone={dueTone}>
            {t(progress.overdue ? 'legal.overdue' : 'legal.due', { when: format.relative(new Date(order.dueAt), now) })}
          </Tag>
        </span>
      </header>
      <FreeText as="h2" className="type-headline wrap-anywhere text-text">
        {order.referenceNo}
      </FreeText>
      <FreeText as="p" className="type-callout text-text-secondary">
        {order.authority}
      </FreeText>
      <Button
        variant="secondary"
        size="lg"
        onPress={() => {
          navigator.push('/super/legal-orders');
        }}
      >
        {t('nav.legal')}
      </Button>
    </article>
  );
}
