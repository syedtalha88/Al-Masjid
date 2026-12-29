// Shared by the admin auth e2e specs (PHASE_01 T1.8 / T1.11): Chromium's virtual passkey authenticator and the
// runtime-test seed hooks (E2E_TEST_HOOKS=1, `pnpm stack:up:test`).
import { readFileSync } from 'node:fs';

import { expect } from '@mc/config/playwright';
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';

export const HOOKS = process.env['E2E_TEST_HOOKS'] === '1';

export type Locale = 'en' | 'hi' | 'ur' | 'te';

/** A UI string from the app's own locale files (`namespace`, dotted `key`) — so specs work in every language. */
export function label(
  locale: Locale,
  namespace:
    'admin' | 'super' | 'common' | 'content' | 'errors' | 'follow' | 'settings' | 'onboarding' | 'guide' | 'permission',
  key: string,
): string {
  const json: unknown = JSON.parse(
    readFileSync(new URL(`../../packages/i18n/locales/${locale}/${namespace}.json`, import.meta.url), 'utf8'),
  );
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], json); // locale JSON
  if (typeof value !== 'string') throw new Error(`no ${locale}/${namespace} ${key}`);
  return value;
}
/** api-admin refuses unsafe requests without its Origin + CSRF header (03 §1). */
export const CSRF = { Origin: new URL(ADMIN_URL).origin, 'X-MC-CSRF': '1' };

/** A platform passkey on this page's browser: discoverable, user-verifying, approves every prompt. */
export async function virtualAuthenticator(
  page: Page,
  options: { readonly synced?: boolean } = {},
): Promise<{ cdp: CDPSession; authenticatorId: string }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      // Synced: one passkey on all phones of the account, as Google and Apple make them.
      ...(options.synced ? { defaultBackupEligibility: true, defaultBackupState: true } : {}),
    },
  });
  return { cdp, authenticatorId };
}

/**
 * A passkey step-up for the admin signed in on `page` (on the admin origin, with `virtualAuthenticator`): opens the
 * 5-minute window ★ actions need, without driving a screen (D7 — e2e clean-up calls the Super Admin API directly).
 */
export async function stepUp(page: Page): Promise<void> {
  const status = await page.evaluate(async (csrf) => {
    const bytes = (text: string) =>
      Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)), (char) =>
        char.charCodeAt(0),
      );
    const text = (buffer: ArrayBuffer) =>
      btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    const headers = { ...csrf, 'Content-Type': 'application/json' };
    const optionsResponse = await fetch('/api/admin/auth/step-up/options', { method: 'POST', headers: csrf });
    if (!optionsResponse.ok) return `options ${String(optionsResponse.status)}: ${await optionsResponse.text()}`;
    // the API's request options JSON (WebAuthn L3 PublicKeyCredentialRequestOptionsJSON)
    const options = (await optionsResponse.json()) as {
      challenge: string;
      rpId?: string;
      timeout?: number;
      userVerification?: UserVerificationRequirement;
      allowCredentials?: { id: string; type: 'public-key' }[];
    };
    const credential = (await navigator.credentials.get({
      publicKey: {
        challenge: bytes(options.challenge),
        ...(options.rpId ? { rpId: options.rpId } : {}),
        ...(options.timeout ? { timeout: options.timeout } : {}),
        ...(options.userVerification ? { userVerification: options.userVerification } : {}),
        allowCredentials: (options.allowCredentials ?? []).map((entry) => ({ type: entry.type, id: bytes(entry.id) })),
      },
    })) as PublicKeyCredential; // the virtual authenticator always answers
    const response = credential.response as AuthenticatorAssertionResponse;
    const verified = await fetch('/api/admin/auth/step-up/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        response: {
          id: credential.id,
          rawId: text(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: text(response.clientDataJSON),
            authenticatorData: text(response.authenticatorData),
            signature: text(response.signature),
            ...(response.userHandle ? { userHandle: text(response.userHandle) } : {}),
          },
          clientExtensionResults: {},
        },
      }),
    });
    return verified.ok ? verified.status : `verify ${String(verified.status)}: ${await verified.text()}`;
  }, CSRF);
  expect(status, 'passkey step-up').toBe(204);
}

/**
 * The 03 §2 login limits (30 / 10 min / IP — DECISIONS #81) count per IP, and every spec here comes from the same one: each starts
 * from zero. Two of these specs running AT THE SAME TIME still share one budget — CI runs one worker; locally run
 * them with `--workers=1`.
 */
export async function resetRateLimits(request: APIRequestContext): Promise<void> {
  const response = await request.delete(`${ADMIN_URL}/api/admin/test/rate-limits`, { headers: CSRF });
  expect(response.status()).toBe(200);
  // api-public's counters of this machine's IP (5 grievances a day — F80).
  expect((await request.delete(`${APP_URL}/api/v1/test/rate-limits`)).status()).toBe(200);
}

/** A new Super Admin invite, as `deploy.sh --bootstrap-super-admin` would print it; returns the token. */
export async function seedSuperAdminInvite(
  request: APIRequestContext,
  displayName: string,
  uiLocale: Locale = 'en',
): Promise<string> {
  const seeded = await request.post(`${ADMIN_URL}/api/admin/test/super-admin-invite`, {
    data: { displayName, uiLocale },
    headers: CSRF,
  });
  expect(seeded.status()).toBe(201);
  return new URL(((await seeded.json()) as { inviteUrl: string }).inviteUrl).hash.slice(1);
}

/** Opens an invite link and creates the passkey (07 B1). */
export async function registerWithInvite(
  page: Page,
  inviteUrl: string,
  displayName: string,
  locale: Locale = 'en',
  beforeCreate?: () => Promise<void>,
): Promise<void> {
  await page.goto(inviteUrl);
  await expect(page.getByRole('heading', { name: new RegExp(displayName) })).toBeVisible();
  await beforeCreate?.();
  await page.getByRole('button', { name: label(locale, 'admin', 'invite.create') }).click();
  await expect(page.getByText(label(locale, 'admin', 'invite.done')).first()).toBeVisible();
  // The done screen opens the home page by itself; a call into the page before that would be cut off.
  await page.waitForURL(`${ADMIN_URL}/`);
}

export const me = (page: Page) => page.request.get(`${ADMIN_URL}/api/admin/auth/me`);
