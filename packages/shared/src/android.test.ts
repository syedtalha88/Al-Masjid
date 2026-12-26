import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ANDROID_APP, type AndroidApp, assertAndroidApp, assetLinks, twaManifest } from './android.ts';
import { BRAND } from './brand.ts';
import { webManifest } from './pwa.ts';

// PHASE_09 T9.7 (DECISIONS #237): the Android app's settings, the link statement and Bubblewrap's project file.

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => (i + 1).toString(16).padStart(2, '0').toUpperCase()).join(':');
const SECOND = FINGERPRINT.replace('01', 'FF');
const ready: AndroidApp = {
  ...ANDROID_APP,
  packageId: 'org.example.masjid',
  packageIdConfirmed: true,
  fingerprints: [FINGERPRINT],
};

describe('assetLinks', () => {
  it('does not exist while no fingerprint is set', () => {
    expect(assetLinks({ ...ANDROID_APP, fingerprints: [] })).toBeNull();
  });

  it('names the package and every certificate (hybrid signing has three)', () => {
    expect(assetLinks({ ...ready, fingerprints: [FINGERPRINT, SECOND] })).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'org.example.masjid',
          sha256_cert_fingerprints: [FINGERPRINT, SECOND],
        },
      },
    ]);
  });

  it.each([
    ['a SHA-1 fingerprint', { fingerprints: [FINGERPRINT.slice(0, 59)] }],
    ['lower case', { fingerprints: [FINGERPRINT.toLowerCase()] }],
    ['a line break behind it', { fingerprints: [`${FINGERPRINT}\n`] }],
    ['the same one twice', { fingerprints: [FINGERPRINT, FINGERPRINT] }],
    ['an unconfirmed package name', { packageIdConfirmed: false }],
    ['a package name of one part', { packageId: 'masjid' }],
    ['a package name with a dash', { packageId: 'org.al-masjid.app' }],
    ['a package part that starts with a digit', { packageId: 'org.1masjid' }],
    ['version code 0', { versionCode: 0 }],
    ['a broken version code', { versionCode: 1.5 }],
  ] as const)('refuses %s', (_name, change) => {
    expect(() => assetLinks({ ...ready, ...change })).toThrow(/^android: /);
  });
});

describe('ANDROID_APP', () => {
  it('has the package name the owner decided, for ever (DECISIONS #238)', () => {
    expect(ANDROID_APP).toMatchObject({ packageId: 'com.almasjids.app', packageIdConfirmed: true });
  });

  it('is valid', () => {
    expect(() => {
      assertAndroidApp(ANDROID_APP);
    }).not.toThrow();
  });
});

describe('twaManifest', () => {
  it('android/twa-manifest.json is up to date (`pnpm android:project`)', () => {
    const committed = readFileSync(new URL('../../../android/twa-manifest.json', import.meta.url), 'utf8');
    expect(committed.replaceAll('\r\n', '\n')).toBe(`${JSON.stringify(twaManifest(), null, 2)}\n`);
  });

  it('takes name, colours and shortcuts from the brand and the web app', () => {
    const manifest = twaManifest('production', ready);
    const web = webManifest('app');
    expect(manifest).toMatchObject({
      packageId: 'org.example.masjid',
      host: ANDROID_APP.hosts.production,
      name: BRAND.name,
      launcherName: BRAND.shortName,
      themeColor: BRAND.colors.theme,
      backgroundColor: BRAND.colors.background,
      display: web.display,
      orientation: web.orientation,
      launchHandlerClientMode: web.launch_handler?.client_mode,
      enableNotifications: true,
      fallbackType: 'customtabs',
    });
    expect(manifest.shortcuts.map((item) => new URL(item.url).pathname + new URL(item.url).search)).toEqual(
      web.shortcuts?.map((item) => item.url),
    );
    // Google Play allows 30 characters.
    expect(manifest.name.length).toBeLessThanOrEqual(30);
  });

  it('asks for nothing but notifications: no location delegation, billing or other feature', () => {
    expect(twaManifest().features).toEqual({});
  });

  it('staging: the staging site only, and a name that says so', () => {
    const manifest = twaManifest('staging', ready);
    expect(manifest.host).toBe(ANDROID_APP.hosts.staging);
    expect(manifest.name).toBe(`${BRAND.name} (staging)`);
    expect(JSON.stringify(manifest)).not.toContain(`//${ANDROID_APP.hosts.production}`);
  });
});
