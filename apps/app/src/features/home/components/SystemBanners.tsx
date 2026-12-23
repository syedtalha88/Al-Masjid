// The Super Admin's banners on Home (07 A17, PHASE_08 T8.9): an incident notice for every musalli, then the
// maintenance banner — from `/config` (cached 60 s at the edge and offline), in the reader's language.
import { useLocale } from '@mc/i18n/react';
import type { PublicConfig } from '@mc/shared/contracts/public';
import { NoticeBanner } from '@mc/ui/components';
import { crossfadeIn, makeRoom, useMotionPrefs } from '@mc/ui/motion';
import { type ReactNode, useLayoutEffect, useRef } from 'react';

export interface SystemBannersProps {
  readonly config: PublicConfig | undefined;
  /** The rest of Home, below the banners. */
  readonly children: ReactNode;
}

/**
 * The banners stand above `children`. On a first start they arrive after Home is on the screen: then they fade in and Home
 * glides down for them. A jump there moved the button a finger was about to touch (T9.3: layout shift 0.04 to 0.13).
 */
export function SystemBanners({ config, children }: SystemBannersProps) {
  const { locale } = useLocale();
  const incident = config?.incidentBanner?.[locale];
  const maintenance = config?.maintenanceBanner?.[locale];
  const { reduced } = useMotionPrefs();
  const banners = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const shown = [incident, maintenance].some(Boolean);
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    const late = shown && !wasShown.current;
    wasShown.current = shown;
    if (!late || reduced || !banners.current || !content.current) return;
    const effects = [crossfadeIn(banners.current), makeRoom(content.current, banners.current.offsetHeight)];
    return () => {
      for (const effect of effects) effect.stop();
    };
  }, [shown, reduced]);
  return (
    <>
      {shown ? (
        <div ref={banners} className="flex flex-col gap-2 pb-4">
          {incident ? <NoticeBanner tone="danger">{incident}</NoticeBanner> : null}
          {maintenance ? <NoticeBanner tone="info">{maintenance}</NoticeBanner> : null}
        </div>
      ) : null}
      <div ref={content}>{children}</div>
    </>
  );
}
