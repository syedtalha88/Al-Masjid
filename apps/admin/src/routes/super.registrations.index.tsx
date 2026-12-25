import { useLocale, useTranslation } from '@mc/i18n/react';
import { REGISTRATION_STATUSES } from '@mc/shared/contracts';
import { ChipGroup, EmptyState, FreeText, ListRow, SkeletonText, Tag } from '@mc/ui/components';
import { MasjidTile } from '@mc/ui/icons';
import { useNavigator } from '@mc/ui/navigation';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { superApi } from '../features/super/api/super-api.ts';
import { SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/registrations/')({
  component: Registrations,
});

type Status = (typeof REGISTRATION_STATUSES)[number];
const STATUS_KEY = { open: 'statusOpen', approved: 'statusApproved', rejected: 'statusRejected' } as const;

/**
 * C2b Registrations (demo plan D5e, DECISIONS #201): masjids that registered themselves — waiting first, then decided
 * ones. Never phone or address here; the detail screen checks and decides.
 */
function Registrations() {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  const navigator = useNavigator();
  const [status, setStatus] = useState<Status>('open');
  const list = useQuery({
    queryKey: ['super', 'registrations', status],
    queryFn: ({ signal }) => superApi.registrations(status, signal),
  });
  const rows = list.data?.registrations ?? [];

  return (
    <SuperFrame title={t('nav.registrations')} section="registrations">
      <ChipGroup<Status>
        label={t('nav.registrations')}
        value={status}
        onChange={setStatus}
        chips={REGISTRATION_STATUSES.map((value) => ({ id: value, label: t(`registrations.${STATUS_KEY[value]}`) }))}
      />
      <div className="mt-4">
        {list.isPending ? (
          <SkeletonText lines={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            illustration={<MasjidTile size="lg" />}
            title={t('registrations.empty')}
            body={t('registrations.emptyBody')}
            className="mt-8"
          />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
            {rows.map((row) => (
              <li key={row.id}>
                <ListRow
                  className="px-4"
                  leading={<MasjidTile />}
                  title={<FreeText>{row.masjidName}</FreeText>}
                  subtitle={[row.area, row.city, row.state].filter(Boolean).join(', ')}
                  meta={
                    <span>
                      <FreeText>{row.applicantName}</FreeText> · {t(`registrations.roles.${row.applicantRole}`)} ·{' '}
                      {format.date(new Date(row.createdAt), 'medium')}
                    </span>
                  }
                  trailing={
                    <Tag tone={row.status === 'open' ? 'sun' : row.status === 'approved' ? 'primary' : 'neutral'}>
                      {t(`registrations.${STATUS_KEY[row.status]}`)}
                    </Tag>
                  }
                  chevron
                  onPress={() => {
                    navigator.push(`/super/registrations/${row.id}`);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </SuperFrame>
  );
}
