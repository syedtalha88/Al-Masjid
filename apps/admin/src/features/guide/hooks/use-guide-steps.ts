import { useTranslation } from '@mc/i18n/react';

/** The guide's steps in order: what a new masjid admin does first (PHASE_09 T9.8). */
export const GUIDE_STEPS = ['signIn', 'times', 'notice', 'fix', 'poster', 'help'] as const;
export type GuideStepKey = (typeof GUIDE_STEPS)[number];

export interface GuideStep {
  readonly key: GuideStepKey;
  readonly title: string;
  /** One short instruction per line. */
  readonly lines: readonly string[];
}

/** Left-to-right isolate and its end: the address stays readable inside Urdu text. */
const LRI = String.fromCodePoint(0x2066);
const PDI = String.fromCodePoint(0x2069);

/**
 * The guide's words in the language of the surrounding locale scope. Button and screen names are not typed into the
 * guide: they are the app's own strings, so the printed page always says what the screen says.
 *
 * @param host - the admin app's address, as an admin types it ("admin.example.org").
 * @returns the steps in order; needs the `guide` and `admin` namespaces.
 */
export function useGuideSteps(host: string): readonly GuideStep[] {
  const { t } = useTranslation('guide');
  const { t: ta } = useTranslation('admin');
  return [
    {
      key: 'signIn',
      title: t('signIn.title'),
      lines: [
        t('signIn.open'),
        t('signIn.create', { button: ta('invite.create') }),
        t('signIn.next', { host: `${LRI}${host}${PDI}`, button: ta('login.button') }),
      ],
    },
    {
      key: 'times',
      title: t('times.title'),
      lines: [
        t('times.open', { tile: ta('home.tiles.prayerTimes') }),
        t('times.set'),
        t('times.save', { button: ta('timings.save') }),
      ],
    },
    {
      key: 'notice',
      title: t('notice.title'),
      lines: [
        t('notice.open', { tile: ta('home.tiles.notice') }),
        t('notice.fill'),
        t('notice.publish', { button: ta('notice.publish') }),
      ],
    },
    {
      key: 'fix',
      title: t('fix.title'),
      lines: [
        t('fix.open', { group: ta('home.groups.myMasjid'), tile: ta('home.tiles.myPosts') }),
        t('fix.edit', { button: ta('posts.edit') }),
        t('fix.delete', { button: ta('posts.delete') }),
      ],
    },
    { key: 'poster', title: t('poster.title'), lines: [t('poster.get'), t('poster.place'), t('poster.scan')] },
    { key: 'help', title: t('help.title'), lines: [t('help.message'), t('help.lost')] },
  ];
}
