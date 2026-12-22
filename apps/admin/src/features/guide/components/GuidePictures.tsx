// The quick-start guide's pictures: small drawings of the app's own screens, made of the design system's icons and
// tokens (no photos, no masjid data; the clock times are examples). Decorative — the text next to each says the same.
// Physical units on purpose: the same drawing is printed on paper and shown on the screen (as the QR poster, DECISIONS #177).
import { useTranslation } from '@mc/i18n/react';
import { TONE_CLASS } from '@mc/ui/components';
import {
  CameraIcon,
  ChatCircleIcon,
  FingerprintIcon,
  ListBulletsIcon,
  MegaphoneIcon,
  MosqueIcon,
  PencilIcon,
  PrayerIcon,
  PRAYERS,
  QrCodeIcon,
  TemplateIcon,
  XIcon,
} from '@mc/ui/icons';
import type { ReactNode } from 'react';

import type { GuideStepKey } from '../hooks/use-guide-steps.ts';

function Phone({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex h-[62mm] w-[34mm] flex-col gap-[1.5mm] overflow-hidden rounded-[4mm] border-[0.6mm] border-text bg-bg px-[2mm] pt-[1.5mm] pb-[2.5mm] text-[7pt] text-text">
      <span className="mx-auto h-[0.8mm] w-[8mm] shrink-0 rounded-full bg-text" />
      {children}
    </span>
  );
}

/** The button to tap, with a ring around it. */
function Tap({ children }: { readonly children: ReactNode }) {
  return (
    <span className="mx-[0.8mm] mt-auto flex min-h-[7mm] items-center justify-center rounded-full bg-primary-700 px-[1.5mm] py-[0.6mm] text-center font-semibold text-on-primary ring-[0.8mm] ring-sun">
      {children}
    </span>
  );
}

function ScreenTitle({ icon, children }: { readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <span className="flex items-center gap-[1mm] font-bold">
      <span className="inline-flex shrink-0 text-primary-700">{icon}</span>
      {children}
    </span>
  );
}

function SignInPicture() {
  const { t } = useTranslation('admin');
  return (
    <Phone>
      <span className="mx-auto mt-[4mm] flex size-[11mm] items-center justify-center rounded-full bg-primary-700 text-on-primary">
        <MosqueIcon size={26} />
      </span>
      <span className="mx-auto mt-[4mm] flex size-[17mm] items-center justify-center rounded-full bg-mint-100 text-primary-700">
        <FingerprintIcon size={46} />
      </span>
      <Tap>{t('login.button')}</Tap>
    </Phone>
  );
}

/** Example jamaat times for the drawing, not a masjid's (Latin digits in every language — 09 §4). */
const EXAMPLE_TIMES = ['5:30', '1:30', '5:00', '6:15', '8:00'] as const;

function TimesPicture() {
  const { t } = useTranslation('admin');
  const { t: tc } = useTranslation();
  return (
    <Phone>
      <ScreenTitle icon={<MosqueIcon size={14} />}>{t('timings.jamaat')}</ScreenTitle>
      {PRAYERS.map((prayer, index) => (
        <span
          key={prayer}
          className="flex h-[6.2mm] items-center gap-[1mm] rounded-[1.5mm] border border-border bg-surface px-[1.2mm]"
        >
          <PrayerIcon prayer={prayer} size={13} className="shrink-0 text-facilities" />
          <span className="min-w-0 flex-1 whitespace-nowrap">{tc(`prayer.${prayer}`)}</span>
          <bdi className="font-bold text-primary-700">{EXAMPLE_TIMES[index]}</bdi>
        </span>
      ))}
      <Tap>{t('timings.save')}</Tap>
    </Phone>
  );
}

const NOTICE_TILES = [
  ['drop', 'info'],
  ['lightning', 'sun'],
  ['calendar', 'purple'],
  ['broom', 'primary'],
] as const;

function NoticePicture() {
  const { t } = useTranslation('admin');
  return (
    <Phone>
      <ScreenTitle icon={<MegaphoneIcon size={14} />}>{t('home.tiles.notice')}</ScreenTitle>
      <span className="grid grid-cols-2 gap-[1.5mm]">
        {NOTICE_TILES.map(([icon, tone]) => (
          <span
            key={icon}
            className="flex h-[15mm] items-center justify-center rounded-[1.5mm] border border-border bg-surface"
          >
            <span className={`flex size-[10mm] items-center justify-center rounded-full ${TONE_CLASS[tone]}`}>
              <TemplateIcon name={icon} size={24} />
            </span>
          </span>
        ))}
      </span>
      <Tap>{t('notice.publish')}</Tap>
    </Phone>
  );
}

function FixPicture() {
  const { t } = useTranslation('admin');
  return (
    <Phone>
      <ScreenTitle icon={<ListBulletsIcon size={14} />}>{t('home.tiles.myPosts')}</ScreenTitle>
      <span className="flex flex-col gap-[2mm] rounded-[1.5mm] border border-border bg-surface p-[1.5mm]">
        <span className="flex items-center gap-[1.5mm]">
          <span className={`flex size-[7mm] shrink-0 items-center justify-center rounded-full ${TONE_CLASS.danger}`}>
            <MegaphoneIcon size={16} />
          </span>
          <span className="flex flex-1 flex-col gap-[1mm]">
            <span className="h-[1.2mm] rounded-full bg-text-tertiary" />
            <span className="h-[1.2mm] w-2/3 rounded-full bg-border" />
          </span>
        </span>
        <span className="flex min-h-[7mm] items-center justify-center gap-[1mm] rounded-full border-[0.4mm] border-primary-700 px-[1mm] font-semibold text-primary-700 ring-[0.8mm] ring-sun">
          <PencilIcon size={13} className="shrink-0" />
          {t('posts.edit')}
        </span>
        <span className="flex min-h-[7mm] items-center justify-center gap-[1mm] rounded-full border-[0.4mm] border-danger px-[1mm] font-semibold text-danger">
          <XIcon size={13} className="shrink-0" />
          {t('posts.delete')}
        </span>
      </span>
      <span className="flex h-[14mm] flex-col justify-center gap-[1mm] rounded-[1.5mm] border border-border bg-surface p-[1.5mm]">
        <span className="h-[1.2mm] rounded-full bg-border" />
        <span className="h-[1.2mm] w-1/2 rounded-full bg-border" />
      </span>
    </Phone>
  );
}

/** A poster on the wall and a phone pointing at it. The QR is an icon, never a code that scans. */
function PosterPicture() {
  return (
    <span className="relative flex h-[62mm] w-[34mm] flex-col items-center">
      <span className="flex h-[42mm] w-[30mm] flex-col items-center gap-[2mm] border-[0.6mm] border-text bg-surface pt-[3mm]">
        <span className="flex size-[8mm] items-center justify-center rounded-full bg-primary-700 text-on-primary">
          <MosqueIcon size={20} />
        </span>
        <QrCodeIcon size={84} className="text-text" />
      </span>
      <span className="absolute bottom-0 flex h-[25mm] w-[14mm] items-center justify-center rounded-[2.5mm] border-[0.6mm] border-text bg-mint-100 text-primary-700 ring-[0.8mm] ring-sun">
        <CameraIcon size={32} />
      </span>
    </span>
  );
}

function HelpPicture() {
  return (
    <Phone>
      <span className="mt-[3mm] flex h-[12mm] w-[21mm] flex-col justify-center gap-[1.3mm] self-end rounded-[2mm] bg-mint-200 px-[2mm]">
        <span className="h-[1.2mm] rounded-full bg-primary-700" />
        <span className="h-[1.2mm] w-2/3 rounded-full bg-primary-700" />
      </span>
      <span className="flex h-[12mm] w-[21mm] flex-col justify-center gap-[1.3mm] self-start rounded-[2mm] border border-border bg-surface px-[2mm]">
        <span className="h-[1.2mm] rounded-full bg-text-tertiary" />
        <span className="h-[1.2mm] w-1/2 rounded-full bg-text-tertiary" />
      </span>
      <span className="mx-auto mt-auto mb-[1mm] flex size-[15mm] items-center justify-center rounded-full bg-primary-700 text-on-primary ring-[0.8mm] ring-sun">
        <ChatCircleIcon size={38} />
      </span>
    </Phone>
  );
}

const PICTURES: Readonly<Record<GuideStepKey, () => ReactNode>> = {
  signIn: SignInPicture,
  times: TimesPicture,
  notice: NoticePicture,
  fix: FixPicture,
  poster: PosterPicture,
  help: HelpPicture,
};

/** The drawing for one step (hidden from screen readers). */
export function GuidePicture({ step }: { readonly step: GuideStepKey }) {
  const Picture = PICTURES[step];
  return (
    <span aria-hidden className="inline-flex shrink-0" data-guide-picture={step}>
      <Picture />
    </span>
  );
}
