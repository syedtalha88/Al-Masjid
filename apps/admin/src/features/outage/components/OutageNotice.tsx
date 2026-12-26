import { useTranslation } from '@mc/i18n/react';
import { BlockingNotice } from '@mc/ui/components';

import { useDatabaseDown } from '../hooks/use-database-down.ts';

/**
 * "The app can't save right now" (07 B22, F88): over everything while the database is down, because no read and no change
 * works then. The screen behind it stays as it is, with what was typed; the notice goes by itself.
 */
export function OutageNotice() {
  const { t } = useTranslation('admin');
  const down = useDatabaseDown();
  return (
    <BlockingNotice open={down} title={t('outage.title')}>
      <p>{t('outage.body')}</p>
      <p>{t('outage.check')}</p>
      <p>{t('outage.wait')}</p>
    </BlockingNotice>
  );
}
