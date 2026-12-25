// A2 Home (07 A2, ref-1/1): large title "Assalamu Alaikum" with Gregorian · Hijri date, Qibla and bell; today's dua / hadith / ayah of a followed masjid (DECISIONS #254); the followed
// masjids as a snapping carousel (next jamaat + countdown + jamaat strip each); Ramadan, Eid and "Adhkar after salah"
// (07 A20) cards; the 5 newest updates; empty state; pull-to-refresh; the Super Admin's incident / maintenance banners
// on top (07 A17, T8.9). Everything renders from the persisted cache offline; the clock re-renders
// once a minute (and at midnight), so prayer, Hijri date and cards roll over without a reload.
import { effectiveHijriOffset, hijriForInstant } from '@mc/domain/hijri';
import { useHijriLabel, useLocale, useTranslation } from '@mc/i18n/react';
import type { FeedItem } from '@mc/shared/contracts/public';
import { QrPosterIllustration } from '@mc/ui';
import { Button, Card, Carousel, EmptyState, IconButton, PullToRefresh, SectionHeader } from '@mc/ui/components';
import { AdhkarCard, upcomingCamps } from '@mc/ui/content';
import { BellIcon, CompassIcon, KeyboardIcon } from '@mc/ui/icons';
import { Screen, useNavigator } from '@mc/ui/navigation';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { configQuery } from '../../lib/api/queries.ts';
import { useNow } from '../../lib/clock.ts';
import { useAppData, useDeviceSelector } from '../../lib/data.tsx';
import { masjidName } from '../../lib/masjid.ts';
import { isUnseen } from '../../lib/read-items.ts';
import { setUnseenCount } from '../../lib/unseen.ts';
import { useReadItems } from '../../lib/use-read-items.ts';
import { CampCards } from '../content/components/CampCards.tsx';
import { ItemList } from '../content/ItemList.tsx';
import { DailyTodayCard } from './components/DailyTodayCard.tsx';
import { HomeMasjidCard } from './components/HomeMasjidCard.tsx';
import { EidCard, RamadanCard } from './components/SeasonCards.tsx';
import { SystemBanners } from './components/SystemBanners.tsx';
import { useHomeData } from './hooks/useHomeData.ts';
import { adhkarView, dailyToday, eidView, hasUnseen, prayerView, ramadanView } from './lib/home-view.ts';

export function HomeScreen() {
  const { t } = useTranslation();
  const { locale, format } = useLocale();
  const hijriLabel = useHijriLabel();
  const navigator = useNavigator();
  const now = useNow();
  const { api, store } = useAppData();
  const adhkarDismissed = useDeviceSelector((state) => state.adhkarDismissed);
  const config = useQuery(configQuery(api));
  const data = useHomeData();

  const active = useMemo(
    () => data.masjids.flatMap((masjid) => (masjid.state === 'active' ? [masjid.bundle] : [])),
    [data.masjids],
  );
  const ramadan = useMemo(() => ramadanView(active, now), [active, now]);
  const eid = useMemo(() => eidView(active, now), [active, now]);
  const adhkarOpen = useMemo(() => adhkarView(active, now), [active, now]);
  const adhkar = adhkarOpen && adhkarOpen.key !== adhkarDismissed ? adhkarOpen : null;
  const names = useMemo(() => new Map(active.map((bundle) => [bundle.masjid.id, bundle.masjid])), [active]);
  const adhkarMasjid = adhkar ? names.get(adhkar.masjidId) : undefined;
  // DECISIONS #254: the dua of the day of whichever followed masjid shared one, on top.
  const daily = useMemo(() => dailyToday([...data.itemsByMasjid.values()].flat(), now), [data.itemsByMasjid, now]);
  // 07 A22: blood donation camps announced on the followed masjids' first feed pages, until each camp's end.
  const camps = useMemo(() => upcomingCamps([...data.itemsByMasjid.values()].flat(), now), [data.itemsByMasjid, now]);

  // Date line: today in IST · the Hijri date of the first followed masjid (its offset, its Maghrib rollover).
  const first = active[0];
  const globalOffset = config.data?.globalHijriOffset ?? 0;
  const hijri = useMemo(
    () =>
      hijriForInstant(
        now,
        first ? (prayerView(first, now)?.maghrib ?? null) : null,
        effectiveHijriOffset(first?.masjid.hijriOffset, globalOffset),
      ),
    [first, now, globalOffset],
  );
  const lead = [format.date(now, 'weekday'), hijri ? hijriLabel(hijri.hijri) : null].filter(Boolean).join(' · ');
  return (
    <Screen
      variant="large"
      title={t('home.greeting')}
      lead={lead}
      actions={
        <>
          {/* A14 Qibla (Phase 7) — in every build. */}
          <IconButton
            label={t('home.qibla')}
            icon={<CompassIcon />}
            onPointerDown={() => {
              navigator.preload('/qibla');
            }}
            onPress={() => {
              navigator.presentModal('/qibla');
            }}
          />
          <HomeBell recent={data.recent} itemsByMasjid={data.itemsByMasjid} />
        </>
      }
    >
      <PullToRefresh onRefresh={data.refresh}>
        <SystemBanners config={config.data}>
          {data.empty ? (
            <EmptyState
              className="pt-8"
              illustration={<QrPosterIllustration width={180} />}
              title={t('home.emptyTitle')}
              body={t('home.emptyBody')}
              action={
                <div className="flex w-full max-w-xs flex-col gap-2">
                  <Button
                    size="lg"
                    fullWidth
                    onPress={() => {
                      navigator.presentModal('/scan');
                    }}
                  >
                    {t('home.emptyScan')}
                  </Button>
                  <Button
                    size="lg"
                    variant="secondary"
                    fullWidth
                    leadingIcon={<KeyboardIcon />}
                    onPress={() => {
                      navigator.presentModal('/scan?enter=code');
                    }}
                  >
                    {t('home.emptyCode')}
                  </Button>
                </div>
              }
            />
          ) : (
            <div className="flex flex-col gap-4 pb-6">
              {daily ? <DailyTodayCard item={daily} masjid={names.get(daily.masjidId)} /> : null}
              <section aria-labelledby="home-masjids" className="flex flex-col gap-1">
                <SectionHeader
                  id="home-masjids"
                  title={t('tabs.myMasjids')}
                  onSeeAll={() => {
                    navigator.selectTab('masjids');
                  }}
                />
                {data.failed ? (
                  <Card className="flex flex-col items-start gap-3">
                    <p className="type-body text-text-secondary">{t('appError.body')}</p>
                    <Button variant="outline" onPress={() => void data.refresh()}>
                      {t('appError.retry')}
                    </Button>
                  </Card>
                ) : (
                  <Carousel label={t('tabs.myMasjids')}>
                    {data.masjids.map((masjid) => (
                      <HomeMasjidCard key={masjid.id} masjid={masjid} now={now} onRetry={data.refresh} />
                    ))}
                  </Carousel>
                )}
              </section>
              {ramadan ? <RamadanCard view={ramadan} masjid={names.get(ramadan.masjidId)} /> : null}
              {eid ? <EidCard view={eid} masjid={names.get(eid.masjidId)} /> : null}
              {adhkar ? (
                <AdhkarCard
                  prayer={adhkar.prayer}
                  masjid={adhkarMasjid ? masjidName(adhkarMasjid, locale) : undefined}
                  arabic={adhkar.first.arabic}
                  onSeeAll={() => {
                    navigator.push(`/masjid/${adhkar.masjidId}/adhkar`);
                  }}
                  onDismiss={() => {
                    void store.update((current) => ({ ...current, adhkarDismissed: adhkar.key }));
                  }}
                />
              ) : null}
              <CampCards camps={camps} masjids={names} />
              <section aria-labelledby="home-recent" className="flex flex-col gap-1">
                <SectionHeader
                  id="home-recent"
                  title={t('home.recent')}
                  onSeeAll={() => {
                    navigator.selectTab('updates');
                  }}
                />
                <ItemList
                  items={data.recent}
                  loading={data.recentLoading}
                  masjids={names}
                  now={now}
                  emptyText={t('home.noUpdates')}
                />
              </section>
            </div>
          )}
        </SystemBanners>
      </PullToRefresh>
    </Screen>
  );
}

/**
 * The bell (unseen dot → Updates) and the Updates tab badge count. Its own component: marking items seen re-renders
 * only this, not Home (08 §8 — the write happens while the person is on Updates).
 */
function HomeBell({
  recent,
  itemsByMasjid,
}: {
  readonly recent: readonly FeedItem[];
  readonly itemsByMasjid: ReadonlyMap<string, readonly FeedItem[]>;
}) {
  const { t } = useTranslation();
  const navigator = useNavigator();
  const updatesSeenAt = useDeviceSelector((state) => state.updatesSeenAt);
  const read = useReadItems();
  const unseen = hasUnseen(recent, updatesSeenAt, read);
  // The Updates tab badge: items of the followed masjids' first pages newer than the last Updates visit and not opened
  // since (DECISIONS #212).
  const unseenCount = useMemo(
    () => [...itemsByMasjid.values()].flat().filter((item) => isUnseen(item, updatesSeenAt, read)).length,
    [itemsByMasjid, updatesSeenAt, read],
  );
  useEffect(() => {
    setUnseenCount(unseenCount);
  }, [unseenCount]);
  return (
    <IconButton
      label={unseen ? t('home.updatesNew') : t('home.updates')}
      icon={
        <span className="relative inline-flex">
          <BellIcon />
          {unseen ? (
            <span
              data-unseen-dot
              className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full border-2 border-bg bg-danger"
            />
          ) : null}
        </span>
      }
      onPress={() => {
        navigator.selectTab('updates');
      }}
    />
  );
}
