import { useTranslation } from '@mc/i18n/react';

import { Button } from '../components/Button.tsx';
import { type AskedPermission, type PermissionPlace, permissionPlace } from './watch.ts';

const APP_NOTIFICATIONS = ['androidAppNotifications', 'iosAppNotifications'] as const;
const STEPS = {
  androidBrowser: ['step1', 'step2', 'step3'],
  androidApp: ['step1', 'step2', 'step3'],
  androidAppNotifications: ['step1', 'step2'],
  iosBrowser: ['step1', 'step2'],
  iosApp: ['step1', 'step2'],
  iosAppNotifications: ['step1', 'step2'],
  desktop: ['step1', 'step2'],
} as const;

/** An installed app's notifications are a phone setting; its camera and microphone stay the browser's. */
function routeOf(what: AskedPermission, place: PermissionPlace): keyof typeof STEPS {
  if (what === 'notifications' && place === 'androidApp') return APP_NOTIFICATIONS[0];
  if (what === 'notifications' && place === 'iosApp') return APP_NOTIFICATIONS[1];
  return place;
}

export interface PermissionStepsProps {
  readonly what: AskedPermission;
  /** The app's name under its icon (`BRAND.shortName` / `adminShortName`). */
  readonly app: string;
  /** Shows "Try again" (from this tap the browser may ask once more). */
  readonly onRetry?: () => void;
  readonly busy?: boolean;
  /** Default: this phone's. */
  readonly place?: PermissionPlace;
}

/** How to allow the camera, the microphone or notifications when the browser doesn't ask (any more) — DECISIONS #255. */
export function PermissionSteps({ what, app, onRetry, busy = false, place = permissionPlace() }: PermissionStepsProps) {
  const { t, ready } = useTranslation('permission');
  if (!ready) return <div aria-busy className="h-40" />;
  const route = routeOf(what, place);
  const values = { what: t(`what.${what}`), app, site: window.location.hostname };
  // Every route has its own number of steps, so the key is put together from the table above.
  const steps = STEPS[route].map((step) => t(`${route}.${step}` as `androidApp.step1`, values));
  return (
    <section
      data-permission-steps={what}
      className="flex w-full flex-col gap-3 rounded-md bg-surface-muted p-4 text-start"
    >
      <h2 className="type-headline text-text" role="status">
        {t(`title.${what}`)}
      </h2>
      <p className="type-callout text-text-secondary">{t('why')}</p>
      <ol className="flex flex-col gap-2">
        {[...steps, t('back')].map((step, index) => (
          <li key={index} className="flex items-start gap-3 type-callout text-text">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface font-semibold tabular-nums">
              {String(index + 1)}
            </span>
            <span className="min-w-0 pt-0.5 wrap-anywhere">{step}</span>
          </li>
        ))}
      </ol>
      {onRetry ? (
        <Button variant="secondary" size="lg" fullWidth loading={busy} onPress={onRetry}>
          {t('again')}
        </Button>
      ) : null}
    </section>
  );
}
