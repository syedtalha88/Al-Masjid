import { useLocale, useTranslation } from '@mc/i18n/react';
import type { SuperDeletionRequests } from '@mc/shared/contracts';
import {
  Button,
  EmptyState,
  FreeText,
  IconCircle,
  InfoNote,
  ListRow,
  SectionHeader,
  SkeletonText,
  Tag,
} from '@mc/ui/components';
import { CheckCircleIcon, MosqueIcon, UserCircleIcon } from '@mc/ui/icons';
import { useNavigator } from '@mc/ui/navigation';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { useErrorText } from '../features/auth/hooks/use-session.ts';
import { superApi } from '../features/super/api/super-api.ts';
import { SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/deletion-requests')({
  component: DeletionRequests,
});

type Request = SuperDeletionRequests['requests'][number];

/**
 * C2c Deletion requests (F84, 05 §4, DECISIONS #249): masjid admins who asked for the deletion of their account. The
 * Super Admin handles a request by removing the person on each masjid (C2); there is no delete button here on purpose.
 */
function DeletionRequests() {
  const { t } = useTranslation('super');
  const { t: tc } = useTranslation();
  const errorText = useErrorText();
  const list = useQuery({
    queryKey: ['super', 'deletion-requests'],
    queryFn: ({ signal }) => superApi.deletionRequests(signal),
  });
  const open = list.data?.requests.filter((request) => !request.removedAt) ?? [];
  const done = list.data?.requests.filter((request) => request.removedAt) ?? [];

  return (
    <SuperFrame title={t('nav.deletions')} section="deletions">
      {list.isError && !list.data ? (
        <EmptyState
          title={errorText(list.error)}
          action={
            <Button
              variant="outline"
              onPress={() => {
                void list.refetch();
              }}
            >
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : !list.data ? (
        <SkeletonText lines={6} />
      ) : (
        <div className="flex flex-col gap-8">
          {open.length === 0 ? (
            <EmptyState
              illustration={
                <IconCircle tone="primary" size={48}>
                  <CheckCircleIcon size={24} />
                </IconCircle>
              }
              title={t('deletions.empty')}
              body={t('deletions.emptyBody')}
            />
          ) : (
            <section className="flex flex-col gap-3">
              <p className="type-callout text-text-secondary">{t('deletions.lead')}</p>
              <InfoNote>{t('deletions.legal')}</InfoNote>
              <ul className="flex flex-col gap-3">
                {open.map((request) => (
                  <li key={request.adminId}>
                    <OpenRequest request={request} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {done.length > 0 ? <DoneRequests requests={done} /> : null}
        </div>
      )}
    </SuperFrame>
  );
}

/** One person and their masjids; a masjid opens its screen, where the person is removed. */
function OpenRequest({ request }: { readonly request: Request }) {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  const navigator = useNavigator();
  return (
    <div className="divide-y divide-border rounded-md bg-surface px-4 shadow-e1">
      <ListRow
        leading={<UserCircleIcon />}
        title={<FreeText>{request.displayName}</FreeText>}
        subtitle={t('deletions.asked', { date: format.date(new Date(request.requestedAt), 'medium') })}
      />
      {request.masjids.length === 0 ? <ListRow leading={<MosqueIcon />} title={t('deletions.noMasjid')} /> : null}
      {request.masjids.map((masjid) => (
        <ListRow
          key={masjid.id}
          leading={<MosqueIcon />}
          title={<FreeText>{masjid.name}</FreeText>}
          subtitle={t(`deletions.role.${masjid.role}`)}
          {...(masjid.onlyOwner ? { trailing: <Tag tone="danger">{t('deletions.onlyOwner')}</Tag> } : {})}
          onPress={() => {
            navigator.push(`/super/masjids/${masjid.id}`);
          }}
        />
      ))}
    </div>
  );
}

function DoneRequests({ requests }: { readonly requests: readonly Request[] }) {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t('deletions.done')} />
      <p className="type-footnote text-text-secondary">{t('deletions.doneLead')}</p>
      <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
        {requests.map((request) => (
          <li key={request.adminId}>
            <ListRow
              className="px-4"
              leading={<UserCircleIcon />}
              title={<FreeText>{request.displayName}</FreeText>}
              {...(request.removedAt
                ? {
                    subtitle: t('deletions.removed', { date: format.date(new Date(request.removedAt), 'medium') }),
                  }
                : {})}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
