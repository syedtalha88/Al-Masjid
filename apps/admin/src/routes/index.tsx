import { useTranslation } from '@mc/i18n/react';
import { AdminTile } from '@mc/ui/admin';
import { CountBadge, EmptyState, IconButton, IconCircle, ListRow, RadioCardGroup, Sheet } from '@mc/ui/components';
import {
  CaretDownIcon,
  CaretRightIcon,
  InfoIcon,
  MasjidTile,
  QrCodeIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from '@mc/ui/icons';
import { Pressable } from '@mc/ui/motion';
import { Screen, useNavigator } from '@mc/ui/navigation';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useState } from 'react';

import { SHOW_COMING_SOON } from '../app/build.ts';
import { useSignedInAdmin } from '../features/auth/hooks/use-session.ts';
import { AdminBanners } from '../features/home/components/AdminBanners.tsx';
import { GroupSheet } from '../features/home/components/GroupSheet.tsx';
import { FollowersChip, QuotaPill, TodayStrip } from '../features/home/components/HomeHeader.tsx';
import { useMasjidHome } from '../features/home/hooks/use-masjid-home.ts';
import { useMinute } from '../features/home/hooks/use-minute.ts';
import { useSelectedMasjid } from '../features/home/hooks/use-selected-masjid.ts';
import {
  MEMBER_ACTIONS,
  QUICK_ACTIONS,
  type TileGroup,
  type TileKey,
  TILES,
  visibleGroups,
  visibleTiles,
} from '../features/home/tiles.tsx';
import { superApi } from '../features/super/api/super-api.ts';

// The QR generator loads with the sheet, not with Home.
const MasjidQrSheet = lazy(() =>
  import('../features/masjid-qr/components/MasjidQrSheet.tsx').then((m) => ({ default: m.MasjidQrSheet })),
);

const SHOWN = visibleTiles(SHOW_COMING_SOON);
const GROUPS = visibleGroups(SHOW_COMING_SOON);
const tilesOf = (keys: readonly TileKey[]) => keys.flatMap((key) => SHOWN.filter((tile) => tile.key === key));
const QUICK = tilesOf(QUICK_ACTIONS);
const MEMBER_QUICK = tilesOf(MEMBER_ACTIONS);
const PRAYER_TIMES = TILES.find((tile) => tile.key === 'prayerTimes');

export const Route = createFileRoute('/')({
  component: Home,
});

/**
 * The Super Admin's way into the console (demo plan D4, DECISIONS #198): what is there, and how many things wait —
 * activations, UPI changes, reports, grievances and library drafts (the C1 "Needs your attention" counts).
 */
function SuperEntry({ className }: { readonly className?: string }) {
  const { t } = useTranslation('admin');
  const { t: ts } = useTranslation('super');
  const navigator = useNavigator();
  const dashboard = useQuery({ queryKey: ['super', 'dashboard'], queryFn: ({ signal }) => superApi.dashboard(signal) });
  const waiting = dashboard.data
    ? dashboard.data.counts.pending +
      dashboard.data.attention.payments +
      dashboard.data.attention.reports +
      dashboard.data.attention.grievances +
      dashboard.data.attention.libraryDrafts +
      dashboard.data.attention.registrations
    : 0;
  return (
    <Pressable
      kind="card"
      className={`flex min-h-[88px] w-full items-center gap-4 rounded-lg bg-surface p-4 text-start shadow-e1 ${className ?? ''}`}
      data-super-entry
      onPress={() => {
        navigator.push('/super');
      }}
    >
      <IconCircle tone="primary" size={56}>
        <ShieldCheckIcon size={28} />
      </IconCircle>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="type-headline text-text">{t('home.superAdmin')}</span>
        <span className="type-footnote text-text-secondary">
          {waiting > 0 ? ts('dashboard.waiting', { count: waiting }) : t('home.superAdminHint')}
        </span>
      </span>
      {waiting > 0 ? <CountBadge count={waiting} /> : null}
      <CaretRightIcon size={20} className="shrink-0 text-text-tertiary rtl:-scale-x-100" />
    </Pressable>
  );
}

/**
 * B3 Admin Home: the masjid (switcher when the admin has several) with its followers, the today strip (next jamaat,
 * edit timings), Quick actions (the everyday tasks and Needy people, one tap) and five group cards that open a sheet of their
 * features with hints (demo plan D3, DECISIONS #197) — a group with one feature opens it directly — a tile opens its screen once its task has landed, else "Coming soon";
 * later phases' tiles exist in dev/staging builds only — today's notification quota, and top right the masjid's QR code to show or share (DECISIONS #251) and the account button. Super
 * Admins also get their console here. A community member sees four actions and nothing else (DECISIONS #253). On top: read-only mode and the maintenance banner (T8.9).
 */
function Home() {
  const { t } = useTranslation('admin');
  const navigator = useNavigator();
  const me = useSignedInAdmin();
  // T4.6: this phone's alert subscription is sent again after each sign-in / open (never prompts; lazy module).
  useEffect(() => {
    void import('../features/alerts/use-alerts.ts')
      .then((alerts) => alerts.refreshAlertSubscription())
      .catch(() => undefined);
  }, [me.admin.id]);
  const { masjid, select } = useSelectedMasjid(me.masjids);
  const [switching, setSwitching] = useState(false);
  const [group, setGroup] = useState<TileGroup | null>(null);
  const [qr, setQr] = useState<'closed' | 'open' | 'closing'>('closed');
  const several = me.masjids.length > 1;
  const isSuper = me.admin.role === 'super_admin';
  const isMember = masjid?.role === 'member';
  const now = useMinute();
  const { stats, quota, schedule } = useMasjidHome(masjid?.id);
  const open = (route: string | null, key: string) => {
    navigator.push(route ?? `/soon/${key}`);
  };

  return (
    <Screen
      title={masjid?.name ?? t('home.title')}
      variant="large"
      actions={
        <>
          {masjid ? (
            <IconButton
              label={t('qr.open')}
              icon={<QrCodeIcon size={28} />}
              onPress={() => {
                setQr('open');
              }}
            />
          ) : null}
          <IconButton
            label={t('home.account')}
            icon={<UserCircleIcon size={28} />}
            onPress={() => {
              navigator.push('/account');
            }}
          />
        </>
      }
      {...(several
        ? {
            lead: (
              <Pressable
                kind="button"
                onPress={() => {
                  setSwitching(true);
                }}
                className="-ms-2 inline-flex min-h-14 items-center gap-1 rounded-full px-2 type-subhead-strong text-primary-700"
              >
                {t('home.switchMasjid')}
                <CaretDownIcon size={18} />
              </Pressable>
            ),
          }
        : {})}
    >
      <AdminBanners className="mb-4" />
      {isSuper ? <SuperEntry className="mb-4" /> : null}
      {masjid ? (
        <>
          <div className="mb-4 flex flex-col gap-4">
            <FollowersChip followers={stats.isError ? 0 : stats.data?.followers} />
            {schedule.isError ? null : (
              <TodayStrip
                schedule={schedule.data}
                now={now}
                onEdit={
                  isMember
                    ? undefined
                    : () => {
                        open(PRAYER_TIMES?.route ?? null, 'prayerTimes');
                      }
                }
              />
            )}
          </div>
          <section aria-labelledby="quick-actions" className="@container mb-6 flex flex-col gap-3">
            <h2 id="quick-actions" className="type-headline text-text">
              {t('home.quickActions')}
            </h2>
            {isMember ? <p className="type-subhead text-text-secondary">{t('home.memberNote')}</p> : null}
            <ul className="grid grid-cols-2 gap-3 @max-[19.5rem]:grid-cols-1">
              {(isMember ? MEMBER_QUICK : QUICK).map((tile) => (
                <li key={tile.key} className="flex">
                  <Pressable
                    kind="button"
                    className="flex min-h-16 w-full items-center gap-3 rounded-lg bg-surface px-3 py-2 text-start shadow-e1"
                    onPress={() => {
                      open(tile.route, tile.key);
                    }}
                  >
                    <IconCircle tone={tile.tone} size={44}>
                      {tile.icon}
                    </IconCircle>
                    <span className="line-clamp-2 type-subhead-strong text-text">{t(`home.tiles.${tile.key}`)}</span>
                  </Pressable>
                </li>
              ))}
            </ul>
          </section>
          {isMember ? null : (
            <section aria-labelledby="all-features" className="@container flex flex-col gap-3 pb-6">
              <h2 id="all-features" className="type-headline text-text">
                {t('home.allFeatures')}
              </h2>
              <ul className="grid grid-cols-2 gap-3 @max-[19.5rem]:grid-cols-1">
                {GROUPS.map((item) => (
                  <li key={item.key} className="flex">
                    <AdminTile
                      icon={item.icon}
                      tone={item.tone}
                      label={t(`home.groups.${item.key}`)}
                      hint={item.tiles.map((tile) => t(`home.tiles.${tile.key}`)).join(' · ')}
                      data-group={item.key}
                      onPress={() => {
                        const [only] = item.tiles;
                        if (item.tiles.length === 1 && only) open(only.route, only.key);
                        else setGroup(item);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <GroupSheet
            group={group}
            onClose={() => {
              setGroup(null);
            }}
            onOpen={(tile) => {
              setGroup(null);
              open(tile.route, tile.key);
            }}
          />
          {qr === 'closed' ? null : (
            <Suspense fallback={null}>
              <MasjidQrSheet
                masjidId={masjid.id}
                open={qr === 'open'}
                onClose={() => {
                  setQr('closing');
                }}
              />
            </Suspense>
          )}
          {quota.data && !isMember ? (
            <QuotaPill
              used={quota.data.used}
              limit={quota.data.limit}
              paused={quota.data.paused}
              onPress={() => {
                navigator.push('/notifications');
              }}
            />
          ) : null}
          <div className="pb-4" />
        </>
      ) : isSuper ? null : (
        <EmptyState
          illustration={<MasjidTile size="lg" />}
          title={t('home.noMasjidTitle')}
          body={t('home.noMasjidBody')}
          className="mt-8"
        />
      )}
      {/* T9.8: the printable quick-start guide — also for an admin without a masjid yet, and for the Super Admin. */}
      <ListRow
        className="mb-8 rounded-lg bg-surface px-4 shadow-e1"
        leading={
          <IconCircle tone="sun" size={48}>
            <InfoIcon size={26} />
          </IconCircle>
        }
        title={t('guide.title')}
        subtitle={t('guide.lead')}
        chevron
        onPress={() => {
          navigator.push('/guide');
        }}
      />
      {several ? (
        <Sheet
          open={switching}
          onClose={() => {
            setSwitching(false);
          }}
          title={t('home.chooseMasjid')}
        >
          <RadioCardGroup<string>
            legend={t('home.chooseMasjid')}
            hideLegend
            name="masjid"
            value={masjid?.id ?? null}
            onChange={(id) => {
              select(id);
              setSwitching(false);
            }}
            options={me.masjids.map((m) => ({ value: m.id, title: m.name, leading: <MasjidTile /> }))}
          />
        </Sheet>
      ) : null}
    </Screen>
  );
}
