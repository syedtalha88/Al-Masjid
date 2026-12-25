// PHASE_04 T4.4 — the words of a notification per locale: the masjid's name in the reader's script, the template title
// and ICU body with arguments formatted for that locale (same renderer as the apps), free text as written, the voice
// suffix, delivery hints, and the 3 KB payload budget. Texts are clearly fake placeholders (10 §Fixtures).
import type { PushContent } from '@mc/db/state';
import { itemLabel } from '@mc/i18n/push-text';
import { pushPayloadSchema } from '@mc/shared/contracts/push';
import { describe, expect, it } from 'vitest';

import { cutText, pushMessage, pushOptions } from '../src/push/message.ts';

const BASE: PushContent = {
  publicId: 'seedA0000001',
  masjidId: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  published: true,
  type: 'announcement',
  isImportant: false,
  category: 'general',
  title: undefined,
  body: undefined,
  templateKey: 'test_template',
  templateParams: { prayer: 'maghrib', time: '18:45' },
  hasVoice: false,
  contentVersion: 7,
  masjidName: 'Test Masjid Alpha',
  masjidNameI18n: { ur: 'ٹیسٹ مسجد الف', hi: 'टेस्ट मस्जिद अल्फ़ा' },
  template: {
    title: { en: 'Test timing notice', hi: 'टेस्ट समय सूचना', ur: 'ٹیسٹ وقت اطلاع', te: 'టెస్ట్ సమయ నోటీసు' },
    body: {
      en: 'Test body: {prayer} at {time}.',
      hi: 'टेस्ट: {prayer} {time} बजे।',
      ur: 'ٹیسٹ: {prayer} {time} بجے۔',
      te: 'టెస్ట్: {prayer} {time}కి.',
    },
    params: [
      { name: 'prayer', type: 'prayer' },
      { name: 'time', type: 'time' },
    ],
  },
  campaign: undefined,
  chanda: undefined,
};

/** An item with no template (campaigns, chanda). */
const PLAIN: PushContent = { ...BASE, templateKey: undefined, template: undefined, templateParams: undefined };

describe('pushMessage', () => {
  it('English: masjid name, template title and the formatted body; opens the item', () => {
    const payload = pushMessage(BASE, 'en');
    expect(payload).toMatchObject({
      v: 1,
      t: 'Test Masjid Alpha',
      u: '/items/seedA0000001',
      m: BASE.masjidId,
      cv: 7,
      tag: 'seedA0000001',
      l: 'en',
    });
    expect(payload.b.split('\n')[0]).toBe('Test timing notice');
    expect(payload.b).toContain('Maghrib');
    expect(payload.b).toMatch(/6:45\s?pm/i);
  });

  it('Urdu: the masjid name in its script, the Urdu prayer name, the time LTR-isolated', () => {
    const payload = pushMessage(BASE, 'ur');
    expect(payload.t).toBe('ٹیسٹ مسجد الف');
    expect(payload.b.startsWith('ٹیسٹ وقت اطلاع\n')).toBe(true);
    expect(payload.b).toContain('مغرب');
    expect(payload.b).toContain('⁦'); // F58: times are isolates inside RTL sentences
    expect(payload.l).toBe('ur');
  });

  it('Telugu without a name in its script falls back to the masjid name', () => {
    expect(pushMessage(BASE, 'te').t).toBe('Test Masjid Alpha');
  });

  it("free text keeps the admin's words; a voice note adds the localized suffix", () => {
    const text: PushContent = {
      ...BASE,
      templateKey: undefined,
      template: undefined,
      templateParams: undefined,
      title: 'Test own title',
      body: 'Test own body line one.\nLine two.',
      hasVoice: true,
    };
    expect(pushMessage(text, 'en').b).toBe('Test own title · 🎤 Voice message\nTest own body line one.\nLine two.');
    expect(pushMessage(text, 'hi').b.startsWith('Test own title · 🎤 वॉइस मैसेज')).toBe(true);
  });

  it('daily content without a title uses the label the apps show', () => {
    const daily: PushContent = {
      ...BASE,
      type: 'daily_content',
      category: 'ayah',
      templateKey: undefined,
      template: undefined,
      templateParams: undefined,
    };
    expect(pushMessage(daily, 'en').b).toBe('Today’s Ayah');
  });

  it('an item with no words of its own: the first body line, else the label the apps show for its type', () => {
    const bare: PushContent = { ...BASE, templateKey: undefined, template: undefined, templateParams: undefined };
    const cases: readonly [Partial<PushContent>, string][] = [
      [{ type: 'announcement', category: undefined }, itemLabel('announcement', 'en')],
      [{ type: 'announcement', category: 'general' }, itemLabel('announcement', 'en')],
      [{ type: 'announcement', category: 'jumuah' }, itemLabel('jumuah', 'en')],
      [{ type: 'timing_update', category: undefined }, itemLabel('timing', 'en')],
      [{ type: 'daily_content', category: undefined }, itemLabel('hadith', 'en')],
      [{ type: 'daily_content', category: 'dua' }, itemLabel('dailyDua', 'en')],
      [{ type: 'dua_request', category: 'illness' }, itemLabel('dua', 'en')],
      [{ type: 'chanda_update', category: undefined }, itemLabel('chanda', 'en')],
      [{ type: 'campaign', category: undefined }, itemLabel('campaign', 'en')],
    ];
    for (const [part, label] of cases) expect(pushMessage({ ...bare, ...part }, 'en').b).toBe(label);
    // Free text without a title: its first non-empty line is the headline, the text follows.
    expect(pushMessage({ ...bare, body: '\n  \nTest first line\nTest second line' }, 'en').b).toBe(
      'Test first line\nTest first line\nTest second line',
    );
  });

  it('a new donation campaign: its title and the goal — not the long description (T5.6)', () => {
    const created: PushContent = {
      ...PLAIN,
      type: 'campaign',
      title: 'Test Masjid Renovation Fund',
      body: 'Sample campaign description for development.',
      campaign: { targetPaise: 10_000_000, receivedPaise: 0 },
    };
    expect(pushMessage(created, 'en').b).toBe('Test Masjid Renovation Fund\nNew donation campaign · Goal ₹1,00,000');
    for (const locale of ['hi', 'ur', 'te'] as const) {
      const [head, line] = pushMessage(created, locale).b.split('\n');
      expect(head).toBe('Test Masjid Renovation Fund');
      expect(line).toContain('1,00,000');
      expect(line).not.toContain('{');
      expect(line).not.toBe('New donation campaign · Goal ₹1,00,000');
    }
  });

  it('a campaign amount update: "… raised of …" as the app shows it (T5.6)', () => {
    const updated: PushContent = {
      ...PLAIN,
      type: 'campaign',
      title: 'Test Masjid Renovation Fund',
      body: 'Sample campaign description for development.',
      campaign: { targetPaise: 10_000_000, receivedPaise: 7_200_000 },
    };
    expect(pushMessage(updated, 'en').b).toBe('Test Masjid Renovation Fund\n₹72,000 raised of ₹1,00,000');
    const urdu = pushMessage(updated, 'ur').b;
    expect(urdu).toContain('72,000');
    expect(urdu).toContain('1,00,000');
    expect(urdu).not.toContain('{');
  });

  it('weekly chanda: the label and "… collected in the week of …" (T5.6)', () => {
    const chanda: PushContent = {
      ...PLAIN,
      type: 'chanda_update',
      category: undefined,
      chanda: { weekStart: '2026-11-06', amountPaise: 1_850_000 },
    };
    expect(pushMessage(chanda, 'en').b).toBe('Weekly chanda\n₹18,500 collected in the week of 6 Nov 2026');
    for (const locale of ['hi', 'ur', 'te'] as const) {
      const [head, line] = pushMessage(chanda, locale).b.split('\n');
      expect(head).toBe(itemLabel('chanda', locale));
      expect(line).toContain('18,500');
      expect(line).not.toContain('{');
    }
  });

  it('a template without words in the reader’s language falls back to English; an empty one to the label', () => {
    const template = BASE.template;
    if (!template) throw new Error('BASE has a template');
    const englishOnly: PushContent = {
      ...BASE,
      template: { ...template, title: { en: 'Test timing notice' }, body: { en: 'Test body: {prayer} at {time}.' } },
    };
    expect(pushMessage(englishOnly, 'te').b.split('\n')[0]).toBe('Test timing notice');
    const empty: PushContent = { ...BASE, template: { ...template, title: { en: ' ' }, body: { en: ' ' } } };
    expect(pushMessage(empty, 'en').b).toBe(itemLabel('announcement', 'en'));
  });

  it('a template whose params no longer fit still notifies with its title', () => {
    const broken: PushContent = { ...BASE, templateParams: { prayer: 'not-a-prayer' } };
    expect(pushMessage(broken, 'en').b).toBe('Test timing notice');
  });

  it('long texts are cut on grapheme boundaries and the payload stays within 3 KB', () => {
    const long: PushContent = {
      ...BASE,
      templateKey: undefined,
      template: undefined,
      title: 'T'.repeat(80),
      body: 'ٹیسٹ '.repeat(400),
      masjidName: 'M'.repeat(300),
      masjidNameI18n: {},
    };
    const payload = pushMessage(long, 'ur');
    expect(payload.t.length).toBeLessThanOrEqual(120);
    expect(payload.b.length).toBeLessThanOrEqual(400);
    expect(payload.b.endsWith('…')).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(3072);
    expect(pushPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it('cutText never splits a grapheme', () => {
    expect(cutText('ab👍🏽cd', 4)).toBe('ab…');
    expect(cutText('short', 10)).toBe('short');
  });
});

describe('pushOptions', () => {
  it('important notices and inteqal requests are urgent; announcements live a day, others 12 h; never a Topic', () => {
    expect(pushOptions(BASE)).toEqual({ ttlS: 86_400, urgency: 'normal' }); // no item id for the push service (#142)
    expect(pushOptions({ ...BASE, isImportant: true }).urgency).toBe('high');
    expect(pushOptions({ ...BASE, type: 'dua_request', category: 'inteqal' })).toMatchObject({
      ttlS: 43_200,
      urgency: 'high',
    });
    expect(pushOptions({ ...BASE, type: 'dua_request', category: 'illness' }).urgency).toBe('normal');
  });
});
