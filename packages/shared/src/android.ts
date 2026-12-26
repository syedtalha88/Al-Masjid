import { BRAND } from './brand.ts';
import { ICON_FILES } from './pwa.ts';

/**
 * The Android app on Google Play (PHASE_09 T9.7, DECISIONS #237): a Trusted Web Activity, i.e. the musalli PWA opened by
 * the phone's own browser without an address bar. **This is the only place for its settings**: `android/twa-manifest.json`
 * and `/.well-known/assetlinks.json` are generated from here. Nothing here is secret: the package name and the
 * certificate fingerprints are public by design.
 */
export interface AndroidApp {
  /** The app's permanent id on Google Play. It can never be changed after the first upload. */
  readonly packageId: string;
  /** `true` only once the owner has confirmed `packageId`; until then no file for Google Play can be built. */
  readonly packageIdConfirmed: boolean;
  /**
   * SHA-256 fingerprints (`AA:BB:…`, 32 bytes) of the certificates that sign the app on people's phones, from the Play
   * Console page "Manage Play app signing". With Google's hybrid signing there are three: all of them belong here. The
   * upload key's fingerprint does not. Empty = `/.well-known/assetlinks.json` does not exist (404).
   */
  readonly fingerprints: readonly string[];
  /** Must grow with every upload to Google Play. */
  readonly versionCode: number;
  readonly versionName: string;
  /** The web address the app opens. */
  readonly hosts: { readonly production: string; readonly staging: string };
}

export const ANDROID_APP: AndroidApp = {
  // Decided by the owner (DECISIONS #238). Never change it: Google Play would treat it as another app.
  packageId: 'com.almasjids.app',
  packageIdConfirmed: true,
  fingerprints: [],
  versionCode: 1,
  versionName: '1.0.0',
  hosts: { production: 'app.almasjids.com', staging: 'app-staging.almasjids.com' },
};

/** Where the build puts the file, relative to the web root. */
export const ASSET_LINKS_FILE = '.well-known/assetlinks.json';

/** Android's rule for an application id, narrowed to what Google Play and Java both accept: two parts or more. */
const PACKAGE_ID = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

/**
 * Checks the settings, so a typing mistake stops the build and not the app on people's phones.
 *
 * @throws Error naming the first wrong value.
 */
export function assertAndroidApp(app: AndroidApp): void {
  if (!PACKAGE_ID.test(app.packageId)) throw new Error(`android: bad package name "${app.packageId}"`);
  if (!Number.isInteger(app.versionCode) || app.versionCode < 1) throw new Error('android: bad versionCode');
  const wrong = app.fingerprints.find((fingerprint) => !FINGERPRINT.test(fingerprint));
  if (wrong !== undefined) throw new Error(`android: not a SHA-256 fingerprint (AA:BB:…, 32 parts): "${wrong}"`);
  if (new Set(app.fingerprints).size !== app.fingerprints.length)
    throw new Error('android: a fingerprint is there twice');
  if (app.fingerprints.length > 0 && !app.packageIdConfirmed) {
    throw new Error('android: fingerprints without a confirmed package name');
  }
}

/**
 * The Digital Asset Links statement (`/.well-known/assetlinks.json`): "this Android app may open our links and show the
 * site without an address bar".
 *
 * @returns the statement list, or `null` while no fingerprint is set (the file must not exist then).
 * @throws Error for wrong settings ({@link assertAndroidApp}).
 */
export function assetLinks(app: AndroidApp = ANDROID_APP) {
  assertAndroidApp(app);
  if (app.fingerprints.length === 0) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: app.packageId,
        sha256_cert_fingerprints: [...app.fingerprints],
      },
    },
  ];
}

/**
 * Bubblewrap's project description (`android/twa-manifest.json`). The app verifies every link of its host (`/m/<code>`
 * and `/p/<id>` among them), shows web push as its own notifications (`enableNotifications`) and has no permission
 * besides that one: camera, location and storage stay with the browser. Without a suitable browser it opens a Custom
 * Tab, never a WebView.
 *
 * @param environment - `staging` opens the staging site (same package, for the internal test track only).
 * @throws Error for wrong settings ({@link assertAndroidApp}).
 */
export function twaManifest(environment: keyof AndroidApp['hosts'] = 'production', app: AndroidApp = ANDROID_APP) {
  assertAndroidApp(app);
  const host = app.hosts[environment];
  const url = (path: string) => `https://${host}/${path}`;
  const shortcut = (name: string, path: string) => ({
    name,
    shortName: name,
    url: `https://${host}${path}?source=shortcut`,
    chosenIconUrl: url(ICON_FILES.any192),
  });
  const { background, theme } = BRAND.colors;
  return {
    packageId: app.packageId,
    host,
    name: environment === 'staging' ? `${BRAND.name} (staging)` : BRAND.name,
    launcherName: BRAND.shortName,
    display: 'standalone',
    orientation: 'portrait',
    // The app has one (light) look, so the dark variants are the same.
    themeColor: theme,
    themeColorDark: theme,
    navigationColor: background,
    navigationColorDark: background,
    navigationDividerColor: background,
    navigationDividerColorDark: background,
    backgroundColor: background,
    startUrl: '/?source=twa',
    iconUrl: url(ICON_FILES.any512),
    maskableIconUrl: url(ICON_FILES.maskable512),
    monochromeIconUrl: url(ICON_FILES.badge),
    splashScreenFadeOutDuration: 300,
    enableNotifications: true,
    enableSiteSettingsShortcut: true,
    launchHandlerClientMode: 'focus-existing',
    shortcuts: [shortcut('Updates', '/updates'), shortcut('Qibla', '/qibla')],
    appVersion: app.versionName,
    appVersionCode: app.versionCode,
    minSdkVersion: 24,
    fallbackType: 'customtabs',
    features: {},
    // No key belongs to this repository; the file for Google Play is signed on the owner's PC (android/README.md).
    signingKey: { path: './not-in-the-repository.keystore', alias: 'upload' },
    generatorApp: 'bubblewrap-cli',
  } as const;
}
