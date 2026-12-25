import { useLocale, useTranslation } from '@mc/i18n/react';
import { slaProgress } from '@mc/shared/compliance';
import {
  Button,
  Card,
  EmptyState,
  FreeText,
  IconCircle,
  InfoNote,
  ListRow,
  NoticeBanner,
  SectionHeader,
  SegmentedControl,
  SkeletonText,
  Tag,
  type Tone,
} from '@mc/ui/components';
import {
  BookOpenIcon,
  ChatCircleIcon,
  CheckCircleIcon,
  MasjidTile,
  MosqueIcon,
  QrCodeIcon,
  UserCircleIcon,
  WarningIcon,
} from '@mc/ui/icons';
import { Pressable } from '@mc/ui/motion';
import { useNavigator } from '@mc/ui/navigation';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';

import { useErrorText, useSignedInAdmin } from '../features/auth/hooks/use-session.ts';
import { superApi } from '../features/super/api/super-api.ts';
import { StatusTag, SUPER_SECTIONS, SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/')({
  component: Dashboard,
});

const COUNTS = ['pending', 'active', 'suspended', 'deleted'] as const;
const SLA_KIND_KEY = {
  urgent_report: 'dashboard.slaUrgentReport',
  report: 'dashboard.slaReport',
  grievance_ack: 'dashboard.slaGrievanceAck',
  grievance_resolve: 'dashboard.slaGrievanceResolve',
  legal_order: 'dashboard.slaLegalOrder',
} as const;
/** Where a timer's row leads. */
const SLA_SCREEN = (kind: keyof typeof SLA_KIND_KEY) =>
  kind.startsWith('grievance')
    ? '/super/grievances'
    : kind === 'legal_order'
      ? '/super/legal-orders'
      : '/super/reports';

/** C1 "Needs your attention" (demo plan D4, DECISIONS #198): one card per queue, its count, and where it leads. */
const ATTENTION: readonly {
  key: 'registrations' | 'activations' | 'payments' | 'reports' | 'grievances' | 'libraryDrafts' | 'deletionRequests';
  icon: ReactNode;
  tone: Tone;
  path: string;
}[] = [
  { key: 'registrations', icon: <MosqueIcon size={24} />, tone: 'info', path: '/super/registrations' },
  { key: 'activations', icon: <MosqueIcon size={24} />, tone: 'primary', path: '/super/masjids?status=pending' },
  { key: 'payments', icon: <QrCodeIcon size={24} />, tone: 'purple', path: '/super/payments' },
  { key: 'reports', icon: <WarningIcon size={24} />, tone: 'danger', path: '/super/reports' },
  { key: 'grievances', icon: <ChatCircleIcon size={24} />, tone: 'sun', path: '/super/grievances' },
  { key: 'libraryDrafts', icon: <BookOpenIcon size={24} />, tone: 'info', path: '/super/library' },
  {
    key: 'deletionRequests',
    icon: <UserCircleIcon size={24} />,
    tone: 'danger',
    path: '/super/deletion-requests',
  },
];

/**
 * C1 Dashboard: the push kill-switch and admin read-only banners (T4.7, T8.9), 24-hour delivery (T4.5), masjid counts and pending activations;
 * the SLA card (open report timers, earliest due first — PHASE_08 T8.3). The masjid figures can be limited to the pilot
 * masjids (T9.8).
 */
function Dashboard() {
  const { t: ta } = useTranslation('admin');
  const { t } = useTranslation('super');
  const { t: tc } = useTranslation();
  const { format } = useLocale();
  const navigator = useNavigator();
  const dashboard = useQuery({ queryKey: ['super', 'dashboard'], queryFn: ({ signal }) => superApi.dashboard(signal) });
  // T9.8: the masjid figures of the pilot masjids only, loaded when asked for.
  const [view, setView] = useState<'all' | 'pilot'>('all');
  const pilot = useQuery({
    queryKey: ['super', 'dashboard', 'pilot'],
    queryFn: ({ signal }) => superApi.pilotDashboard(signal),
    enabled: view === 'pilot',
  });
  const shown = view === 'pilot' ? pilot : dashboard;
  const errorText = useErrorText();
  const me = useSignedInAdmin();

  return (
    <SuperFrame title={ta('home.superAdmin')} section="dashboard">
      <ul className="mb-6 flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1 lg:hidden">
        {SUPER_SECTIONS.filter((s) => s.key !== 'dashboard').map((s) => (
          <li key={s.key}>
            <ListRow
              className="px-4"
              title={t(`nav.${s.key}`)}
              chevron
              onPress={() => {
                navigator.push(s.path);
              }}
            />
          </li>
        ))}
      </ul>

      {dashboard.data?.push.paused ? (
        // T4.7: the kill switch is on — a banner until it is resumed in Settings.
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center gap-3 rounded-md bg-danger-bg p-4 type-callout text-danger"
        >
          <WarningIcon size={20} className="shrink-0" />
          <p className="min-w-0 flex-1">{t('push.pausedBanner')}</p>
          <Button
            variant="outline"
            size="md"
            onPress={() => {
              navigator.push('/super/settings');
            }}
          >
            {t('push.resume')}
          </Button>
        </div>
      ) : null}

      {me.readOnly ? (
        // T8.9: admin read-only mode is on — masjid admins' writes wait until it is turned off in Settings.
        <NoticeBanner
          tone="warning"
          className="mb-6"
          action={
            <Button
              variant="outline"
              size="md"
              onPress={() => {
                navigator.push('/super/settings');
              }}
            >
              {t('readOnly.turnOff')}
            </Button>
          }
        >
          {t('readOnly.onBanner')}
        </NoticeBanner>
      ) : null}

      {dashboard.data && dashboard.data.passkeyAlerts > 0 ? (
        // 04 §3: a passkey whose sign counter went backwards was revoked (possible clone); Super Admins also get a push
        // alert (T4.6).
        <div role="status" className="mb-6 flex items-start gap-3 rounded-md bg-danger-bg p-4 type-callout text-danger">
          <WarningIcon size={20} className="mt-px shrink-0" />
          <p className="min-w-0">{t('dashboard.passkeyAlert', { count: dashboard.data.passkeyAlerts })}</p>
        </div>
      ) : null}

      <section className="mb-8 flex flex-col gap-3" data-attention>
        <SectionHeader title={t('dashboard.attention')} />
        {dashboard.data ? (
          (() => {
            const data = dashboard.data;
            const counts = {
              registrations: data.attention.registrations,
              activations: data.counts.pending,
              payments: data.attention.payments,
              reports: data.attention.reports,
              grievances: data.attention.grievances,
              libraryDrafts: data.attention.libraryDrafts,
              deletionRequests: data.attention.deletionRequests,
            };
            const waiting = ATTENTION.filter((item) => counts[item.key] > 0);
            return waiting.length === 0 ? (
              <Card className="flex items-center gap-4" data-all-clear>
                <IconCircle tone="primary" size={48}>
                  <CheckCircleIcon size={28} />
                </IconCircle>
                <div className="flex flex-col gap-0.5">
                  <span className="type-headline text-text">{t('dashboard.allClear')}</span>
                  <span className="type-callout text-text-secondary">{t('dashboard.allClearBody')}</span>
                </div>
              </Card>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {waiting.map((item) => (
                  <li key={item.key} className="flex">
                    <Pressable
                      kind="card"
                      className="flex w-full flex-col items-start gap-3 rounded-lg bg-surface p-4 text-start shadow-e1"
                      data-attention-card={item.key}
                      onPress={() => {
                        navigator.push(item.path);
                      }}
                    >
                      <IconCircle tone={item.tone} size={44}>
                        {item.icon}
                      </IconCircle>
                      <span className="type-amount-large text-text">{format.number(counts[item.key])}</span>
                      <span className="type-callout text-text-secondary">
                        {t(`dashboard.attentionItems.${item.key}`)}
                      </span>
                    </Pressable>
                  </li>
                ))}
              </ul>
            );
          })()
        ) : (
          <SkeletonText lines={3} />
        )}
      </section>

      {dashboard.data && dashboard.data.sla.length > 0 ? (
        // C1 / 05 §3: open timers, earliest due first; red with under 20 % of the time left (PHASE_08 T8.3).
        <section className="mb-6 flex flex-col gap-3" data-sla-card>
          <SectionHeader title={t('dashboard.sla')} />
          <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
            {dashboard.data.sla.map((timer) => {
              const now = new Date();
              const progress = slaProgress(new Date(timer.startAt), new Date(timer.dueAt), now);
              const when = format.relative(new Date(timer.dueAt), now);
              return (
                <li key={timer.id} data-sla-row={timer.id} data-red={progress.red ? 'true' : 'false'}>
                  <ListRow
                    className="px-4"
                    title={t(SLA_KIND_KEY[timer.kind])}
                    subtitle={t(progress.overdue ? 'reports.overdue' : 'reports.due', { when })}
                    trailing={progress.red ? <Tag tone="danger">{t('dashboard.slaRed')}</Tag> : undefined}
                    chevron
                    onPress={() => {
                      navigator.push(SLA_SCREEN(timer.kind));
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* T9.8 (DECISIONS #220): everything below follows this choice; what waits and the deadlines above never do. */}
      <SegmentedControl<'all' | 'pilot'>
        label={t('dashboard.show')}
        className="mb-6 max-w-md"
        value={view}
        onChange={setView}
        segments={[
          { id: 'all', label: t('dashboard.showAll') },
          { id: 'pilot', label: t('dashboard.showPilot') },
        ]}
      />
      {shown.isError ? (
        <EmptyState
          className="mb-6"
          title={errorText(shown.error)}
          action={
            <Button
              size="lg"
              onPress={() => {
                void shown.refetch();
              }}
            >
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : null}
      {view === 'pilot' && shown.data && COUNTS.every((status) => shown.data.counts[status] === 0) ? (
        <InfoNote className="mb-6">{t('dashboard.pilotNone')}</InfoNote>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t('dashboard.counts')}
          onSeeAll={() => {
            navigator.push(view === 'pilot' ? '/super/masjids?pilot=true' : '/super/masjids');
          }}
        />
        {shown.data ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {COUNTS.map((status) => (
              <li key={status}>
                <Card className="flex flex-col items-start gap-2">
                  <span className="type-amount-large text-text">{format.number(shown.data.counts[status])}</span>
                  <StatusTag status={status} />
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <SkeletonText lines={2} />
        )}
      </section>

      {shown.data ? (
        // T5.6: donation campaigns running right now, across all masjids.
        <Card className="mt-3 flex items-center gap-3" data-active-campaigns>
          <span className="type-amount-large text-text">{format.number(shown.data.activeCampaigns)}</span>
          <span className="type-callout text-text-secondary">{t('dashboard.campaigns')}</span>
        </Card>
      ) : null}

      <section className="mt-8 flex flex-col gap-3" data-push-stats>
        <SectionHeader title={t('push.stats')} />
        {shown.data ? (
          <Card className="flex flex-col gap-1">
            <span className="type-headline text-text">
              {shown.data.push.successRate === null
                ? t('push.rateNone')
                : t('push.rate', { rate: shown.data.push.successRate })}
            </span>
            <span className="type-callout text-text-secondary">
              {t('push.statsLine', {
                sent: shown.data.push.sent,
                failed: shown.data.push.failed,
                pruned: shown.data.push.pruned,
              })}
            </span>
            <span className="type-footnote text-text-tertiary">
              {t('push.jobs', {
                jobs: shown.data.push.jobs,
                running: shown.data.push.running,
                failedJobs: shown.data.push.failedJobs,
              })}
            </span>
          </Card>
        ) : (
          <SkeletonText lines={2} />
        )}
      </section>

      <section className="mt-8 flex flex-col gap-3">
        <SectionHeader title={t('dashboard.pending')} />
        {shown.data ? (
          shown.data.pending.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
              {shown.data.pending.map((m) => (
                <li key={m.id}>
                  <ListRow
                    className="px-4"
                    leading={<MasjidTile />}
                    title={<FreeText>{m.name}</FreeText>}
                    subtitle={[m.area, m.city].filter(Boolean).join(', ')}
                    meta={t('masjids.admins', { count: m.adminCount })}
                    chevron
                    onPress={() => {
                      navigator.push(`/super/masjids/${m.id}`);
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <InfoNote>{t('dashboard.noPending')}</InfoNote>
          )
        ) : (
          <SkeletonText lines={3} />
        )}
      </section>

      <section className="mt-8 flex flex-col gap-3" data-change-requests>
        <SectionHeader title={t('dashboard.changeRequests')} />
        {shown.data ? (
          shown.data.changeRequests.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
              {shown.data.changeRequests.map((request) => (
                <li key={request.id}>
                  <ListRow
                    className="px-4"
                    leading={<MasjidTile />}
                    title={<FreeText>{request.masjidName}</FreeText>}
                    subtitle={<FreeText>{request.note}</FreeText>}
                    subtitleLines={3}
                    meta={format.date(new Date(request.at), 'medium')}
                    chevron
                    onPress={() => {
                      navigator.push(`/super/masjids/${request.masjidId}`);
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <InfoNote>{t('dashboard.noChangeRequests')}</InfoNote>
          )
        ) : (
          <SkeletonText lines={3} />
        )}
      </section>

      <section className="mt-8 flex flex-col gap-3" data-recent-audit>
        <SectionHeader
          title={t('dashboard.recent')}
          onSeeAll={() => {
            navigator.push('/super/audit');
          }}
        />
        {shown.data ? (
          shown.data.recentAudit.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
              {shown.data.recentAudit.map((entry, index) => (
                <li key={`${entry.at}-${String(index)}`}>
                  <ListRow
                    className="px-4"
                    title={<span dir="ltr">{entry.action}</span>}
                    meta={format.relative(new Date(entry.at), new Date())}
                    {...(entry.masjidId
                      ? {
                          chevron: true,
                          onPress: () => {
                            navigator.push(`/super/audit?masjid=${entry.masjidId ?? ''}`);
                          },
                        }
                      : {})}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <InfoNote>{t('dashboard.recentNone')}</InfoNote>
          )
        ) : (
          <SkeletonText lines={4} />
        )}
      </section>
    </SuperFrame>
  );
}
