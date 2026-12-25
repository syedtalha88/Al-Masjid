import { NATIVE_NAME } from '@mc/i18n/locales';
import { useLocale, useTranslation } from '@mc/i18n/react';
import type { AdminMyData } from '@mc/shared/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  FreeText,
  ListRow,
  NoticeBanner,
  SectionHeader,
  SkeletonText,
} from '@mc/ui/components';
import {
  DeviceMobileIcon,
  EnvelopeIcon,
  FingerprintIcon,
  GlobeIcon,
  MosqueIcon,
  ShieldCheckIcon,
  TrashIcon,
  UserCircleIcon,
} from '@mc/ui/icons';
import { Screen } from '@mc/ui/navigation';
import type { ReactNode } from 'react';

import { StepUpProvider } from '../../auth/components/StepUpProvider.tsx';
import { useMyData } from '../hooks/use-my-data.ts';

/**
 * B21 "My data" (F84, 05 §4): the signed-in admin's own details in one place, and — for a masjid admin — the request to
 * delete the account. The request goes to the Super Admin; nothing is deleted by it (DECISIONS #249).
 */
export function MyDataScreen() {
  const { t } = useTranslation('admin');
  return (
    <Screen title={t('myData.title')}>
      <StepUpProvider>
        <MyDataContent />
      </StepUpProvider>
    </Screen>
  );
}

function MyDataContent() {
  const { t } = useTranslation('admin');
  const { t: tc } = useTranslation();
  const my = useMyData();
  if (my.error) {
    return (
      <EmptyState
        title={my.error}
        action={
          <Button variant="outline" onPress={my.retry}>
            {tc('appError.retry')}
          </Button>
        }
      />
    );
  }
  if (!my.data) return <SkeletonText lines={8} />;
  return (
    <div className="flex flex-col gap-8 pb-10">
      {/* Only text: focusable, so that a keyboard can scroll it (a Super Admin has no control below it). */}
      <div
        role="region"
        aria-label={t('myData.title')}
        // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- axe scrollable-region-focusable
        tabIndex={0}
        className="flex flex-col gap-8 rounded-md outline-offset-4 focus-visible:outline-2 focus-visible:outline-primary-700"
      >
        <p className="type-callout text-text-secondary">{t('myData.lead')}</p>
        <Details data={my.data} />
        {/* The periods are those of the retention job (02 §6). */}
        <p className="type-footnote text-text-secondary">{t('myData.alsoKept')}</p>
      </div>
      {my.data.profile.role === 'masjid_admin' ? <Deletion my={my} data={my.data} /> : null}
    </div>
  );
}

function Rows({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={title} />
      <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">{children}</ul>
    </section>
  );
}

/** One fact: the icon, the value large, what it is (or its date) below. */
function Fact({ icon, value, note }: { readonly icon: ReactNode; readonly value: ReactNode; readonly note?: string }) {
  return (
    <li>
      <ListRow className="px-4" leading={icon} title={value} subtitle={note} />
    </li>
  );
}

function Details({ data }: { readonly data: AdminMyData }) {
  const { t } = useTranslation('admin');
  const { format } = useLocale();
  const { profile } = data;
  const now = new Date();
  const day = (iso: string) => format.date(new Date(iso), 'medium');
  const used = (iso: string) => t('myData.lastUsed', { time: format.relative(new Date(iso), now) });
  /** A number or an address reads left-to-right in Urdu too. */
  const typed = (value: string | null) =>
    value === null ? (
      t('myData.none')
    ) : (
      <bdi dir="ltr" className="break-all">
        {value}
      </bdi>
    );
  return (
    <>
      <Rows title={t('myData.profile')}>
        <Fact icon={<UserCircleIcon />} value={<FreeText>{profile.displayName}</FreeText>} note={t('myData.name')} />
        <Fact icon={<DeviceMobileIcon />} value={typed(profile.phone)} note={t('myData.phone')} />
        <Fact icon={<EnvelopeIcon />} value={typed(profile.email)} note={t('myData.email')} />
        <Fact icon={<GlobeIcon />} value={NATIVE_NAME[profile.uiLocale]} note={t('myData.language')} />
      </Rows>
      <p className="-mt-5 type-footnote text-text-secondary">
        {t('myData.created', { date: day(profile.createdAt) })}
        {profile.lastLoginAt ? (
          <>
            <br />
            {t('myData.lastLogin', { date: day(profile.lastLoginAt) })}
          </>
        ) : null}
      </p>

      {profile.role === 'masjid_admin' ? (
        <Rows title={t('myData.masjids')}>
          {data.masjids.length === 0 ? <Fact icon={<MosqueIcon />} value={t('myData.noMasjids')} /> : null}
          {data.masjids.map((masjid) => (
            <Fact
              key={masjid.id}
              icon={<MosqueIcon />}
              value={<FreeText>{masjid.name}</FreeText>}
              note={`${t(`myData.${masjid.role}`)} · ${t('myData.since', { date: day(masjid.since) })}`}
            />
          ))}
        </Rows>
      ) : null}

      {/* Without a passkey they log in with the e-mail address or Google: that is the address above. */}
      {data.passkeys.length > 0 ? (
        <Rows title={t('account.passkeys')}>
          {data.passkeys.map((login) => (
            <Fact
              key={`${login.label} ${login.createdAt}`}
              icon={<FingerprintIcon />}
              value={<FreeText>{login.label}</FreeText>}
              note={
                login.lastUsedAt ? used(login.lastUsedAt) : t('account.passkeyAdded', { date: day(login.createdAt) })
              }
            />
          ))}
        </Rows>
      ) : null}

      <Rows title={t('account.sessions')}>
        {data.sessions.map((session) => (
          <Fact
            key={`${session.device ?? ''} ${session.createdAt}`}
            icon={<DeviceMobileIcon />}
            value={session.device ?? t('account.unknownDevice')}
            note={used(session.lastSeenAt)}
          />
        ))}
      </Rows>

      <Rows title={t('myData.agreed')}>
        {data.undertakings.length === 0 ? <Fact icon={<ShieldCheckIcon />} value={t('myData.agreedNone')} /> : null}
        {data.undertakings.map((undertaking) => (
          <Fact
            key={`${undertaking.version} ${undertaking.acceptedAt}`}
            icon={<ShieldCheckIcon />}
            value={t('myData.agreedVersion', { version: undertaking.version })}
            note={t('myData.agreedOn', { date: day(undertaking.acceptedAt) })}
          />
        ))}
      </Rows>
    </>
  );
}

function Deletion({ my, data }: { readonly my: ReturnType<typeof useMyData>; readonly data: AdminMyData }) {
  const { t } = useTranslation('admin');
  const { format } = useLocale();
  const owner = data.masjids.some((masjid) => masjid.role === 'owner');
  return (
    <section className="flex flex-col gap-3" data-account-deletion>
      <SectionHeader title={t('myData.deleteTitle')} />
      {data.removedAt ? (
        // Done: nothing to ask for or take back any more (DECISIONS #249).
        <NoticeBanner tone="info">
          {t('myData.removed', { date: format.date(new Date(data.removedAt), 'medium') })}
        </NoticeBanner>
      ) : data.deletionRequestedAt ? (
        <>
          <NoticeBanner tone="info">
            {t('myData.waiting', { date: format.date(new Date(data.deletionRequestedAt), 'medium') })}
          </NoticeBanner>
          <Button size="lg" variant="outline" fullWidth loading={my.keeping} onPress={my.keep}>
            {t('myData.keep')}
          </Button>
        </>
      ) : (
        <>
          <p className="type-footnote text-text-secondary">{t('myData.deleteLead')}</p>
          <Button size="lg" variant="danger" fullWidth leadingIcon={<TrashIcon />} onPress={my.ask}>
            {t('myData.deleteButton')}
          </Button>
        </>
      )}
      <Dialog
        open={my.confirming}
        onClose={my.close}
        title={t('myData.confirmTitle')}
        body={
          <span className="flex flex-col gap-2">
            <span>{t('myData.confirmBody')}</span>
            {owner ? <span>{t('myData.confirmOwner')}</span> : null}
            <span>{t('myData.confirmStays')}</span>
          </span>
        }
        confirmLabel={t('myData.confirmYes')}
        destructive
        loading={my.sending}
        onConfirm={my.send}
      />
    </section>
  );
}
