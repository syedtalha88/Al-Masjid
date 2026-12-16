// Admin Home (demo plan D3, DECISIONS #197): a feature is a Quick action (one tap) or sits in a group card whose sheet
// lists it. `homeFeature(page, 'Adhkar')` hides which — `ready` is visible once Home is, `click()` opens the feature.
import type { Locator, Page } from '@playwright/test';

/** English feature label → its group card's label (`admin:home.groups.*`). */
const GROUP_OF: Readonly<Record<string, string>> = {
  'Prayer Times': 'Prayer & calendar',
  'Special Dates & Ramadan': 'Prayer & calendar',
  Notice: 'Announcements',
  'Bayan Video': 'Announcements',
  'Blood Camp': 'Announcements',
  'Hadith / Ayah': 'Daily deen',
  Adhkar: 'Daily deen',
  Ruqyah: 'Daily deen',
  'Dua Request': 'Community care',
  'Help the Needy': 'Community care',
  'Donation Drive': 'Donations',
  Chanda: 'Donations',
  'My Posts': 'My masjid',
  'Masjid Profile': 'My masjid',
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The "Quick actions" heading — Home has rendered with the signed-in masjid. */
export const homeReady = (page: Page): Locator => page.getByRole('heading', { name: 'Quick actions' });

/** The group card that holds `feature` (English label). */
export function groupCard(page: Page, feature: string): Locator {
  const group = GROUP_OF[feature];
  if (!group) throw new Error(`no home group for "${feature}"`);
  return page.getByRole('button', { name: new RegExp(`^${escape(group)}`) });
}

export interface HomeFeature {
  /** Visible once Home is (the undertaking is accepted, the masjid loaded). */
  readonly ready: Locator;
  /** Opens the feature: its Quick action, else its group card and then its row in the sheet. */
  click(): Promise<void>;
  /** The taps `click()` makes, for tap-count budgets (1 or 2). */
  taps(): Promise<Locator[]>;
}

export function homeFeature(page: Page, feature: string): HomeFeature {
  const quick = page.getByRole('button', { name: feature, exact: true });
  const row = page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${escape(feature)}`) });
  const taps = async () => ((await quick.isVisible()) ? [quick] : [groupCard(page, feature), row]);
  return {
    ready: homeReady(page),
    taps,
    async click() {
      await homeReady(page).waitFor();
      for (const target of await taps()) await target.click();
    },
  };
}
