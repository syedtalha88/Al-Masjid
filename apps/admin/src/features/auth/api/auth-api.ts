// api-admin client for the auth endpoints (03 §4). Same-origin requests (cookie session); every state-changing call
// carries `X-MC-CSRF: 1` — the browser adds the `Origin` the server checks (03 §1). Responses are parsed with the
// shared contracts, so a server/client mismatch fails loudly instead of rendering wrong data.
import type { Locale } from '@mc/i18n/locales';
import {
  type AccountDeletion,
  accountDeletionSchema,
  type AdminMe,
  adminMeSchema,
  type AdminMyData,
  type AdminPasskeyList,
  adminPasskeyListSchema,
  type AdminSessionList,
  adminSessionListSchema,
  type AuthMethods,
  authMethodsSchema,
  creationOptionsSchema,
  googleStartResponseSchema,
  type InviteInfo,
  inviteInfoSchema,
  type InviteLink,
  inviteLinkSchema,
  myDataSchema,
  noContentSchema,
  type PasskeyRemoved,
  passkeyRemovedSchema,
  type RegisterRequest,
  registerResponseSchema,
  type RegisterStatus,
  registerStatusSchema,
  requestOptionsSchema,
  type SignInMethods,
  signInMethodsSchema,
} from '@mc/shared/contracts';
import type { PushSubscriptionInput } from '@mc/shared/contracts/push';
import { type HttpMethod, ProblemError, requestJson, type RequestJsonOptions } from '@mc/shared/http';

import { noteFailure } from '../../outage/server-failed.ts';

export const ADMIN_API = '/api/admin';

const noContent = noContentSchema;

/** Step-ups give the browser a new session cookie: how many started or ended so far, and the one that runs now. */
const renewal: { count: number; running: Promise<unknown> | undefined } = { count: 0, running: undefined };

/** Runs a request whose answer renews the session cookie, so that {@link authApi.me} knows about it. */
async function renewing<T>(work: Promise<T>): Promise<T> {
  renewal.count += 1;
  renewal.running = work;
  try {
    return await work;
  } finally {
    renewal.count += 1;
    if (renewal.running === work) renewal.running = undefined;
  }
}

/**
 * `GET /auth/me`. The server ends the old session the moment a step-up succeeds. A question that was under way then (the app
 * asks when it comes back to the front, also after the phone's screen lock) gets a 401 although the admin is signed in: it
 * waits for the step-up and asks once more. Any other 401 is the answer.
 */
async function me(signal?: AbortSignal): Promise<AdminMe> {
  const ask = () => call(`${ADMIN_API}/auth/me`, adminMeSchema, signal ? { signal } : {});
  const before = renewal.count;
  try {
    return await ask();
  } catch (error) {
    const overlapped = renewal.running !== undefined || renewal.count !== before;
    if (!overlapped || !(error instanceof ProblemError) || error.status !== 401) throw error;
    await renewal.running?.catch(() => undefined);
    return ask();
  }
}

/** One api-admin request (exported for the Super Admin client, which uses `/api/super`). */
export async function call<T>(
  path: string,
  schema: RequestJsonOptions<T>['schema'],
  options: {
    method?: HttpMethod;
    body?: unknown;
    form?: FormData;
    signal?: AbortSignal;
    /** Extra request headers (e.g. `If-Match`). */
    headers?: Readonly<Record<string, string>>;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const answer = requestJson(path, {
    schema,
    method,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.form === undefined ? {} : { form: options.form }),
    ...(options.signal ? { signal: options.signal } : {}),
    headers: { ...options.headers, ...(method === 'GET' ? {} : { 'X-MC-CSRF': '1' }) },
  });
  try {
    return await answer;
  } catch (error) {
    noteFailure(error); // the database may be down (F88)
    throw error;
  }
}

/** Query key of the signed-in admin's ways in (`GET /auth/sign-in-methods`). */
export const SIGN_IN_METHODS_KEY = ['auth', 'sign-in-methods'] as const;

export const authApi = {
  me,
  invite: (token: string, signal?: AbortSignal): Promise<InviteInfo> =>
    call(`${ADMIN_API}/auth/invite/${encodeURIComponent(token)}`, inviteInfoSchema, signal ? { signal } : {}),
  acceptUndertaking: (version: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/undertaking`, noContent, { method: 'POST', body: { version } }),
  /** Alerts on this phone (T4.6): the browser subscription; 409 PUSH_ENDPOINT_IN_USE → subscribe afresh. */
  savePush: (body: PushSubscriptionInput): Promise<undefined> =>
    call(`${ADMIN_API}/auth/push`, noContent, { method: 'PUT', body }),
  removePush: (endpoint: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/push`, noContent, { method: 'DELETE', body: { endpoint } }),
  logout: (): Promise<undefined> => call(`${ADMIN_API}/auth/logout`, noContent, { method: 'POST' }),
  logoutAll: (): Promise<undefined> => call(`${ADMIN_API}/auth/sessions`, noContent, { method: 'DELETE' }),
  sessions: (signal?: AbortSignal): Promise<AdminSessionList> =>
    call(`${ADMIN_API}/auth/sessions`, adminSessionListSchema, signal ? { signal } : {}),
  revokeSession: (id: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/sessions/${encodeURIComponent(id)}`, noContent, { method: 'DELETE' }),
  /** B21 "My data" (05 §4, F84): what the server keeps about the signed-in admin; never kept on the phone. */
  myData: (signal?: AbortSignal): Promise<AdminMyData> =>
    call(`${ADMIN_API}/auth/my-data`, myDataSchema, signal ? { signal } : {}),
  /** ★ Asks the Super Admin to delete the own account; nothing is deleted by it (DECISIONS #249). */
  requestDeletion: (): Promise<AccountDeletion> =>
    call(`${ADMIN_API}/auth/deletion-request`, accountDeletionSchema, { method: 'POST' }),
  cancelDeletion: (): Promise<undefined> => call(`${ADMIN_API}/auth/deletion-request`, noContent, { method: 'DELETE' }),
  passkeys: (signal?: AbortSignal): Promise<AdminPasskeyList> =>
    call(`${ADMIN_API}/auth/passkeys`, adminPasskeyListSchema, signal ? { signal } : {}),
  renamePasskey: (id: string, label: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/passkeys/${encodeURIComponent(id)}`, noContent, { method: 'PATCH', body: { label } }),
  /**
   * ★ F81: `signedOut` when this phone used the removed login; `emailLogin`: what became of the e-mail login.
   *
   * @param emailToo - end the e-mail login also when it is this phone's own passkey (AP2).
   */
  removePasskey: (id: string, emailToo: boolean): Promise<PasskeyRemoved> =>
    call(
      `${ADMIN_API}/auth/passkeys/${encodeURIComponent(id)}${emailToo ? '?email=remove' : ''}`,
      passkeyRemovedSchema,
      { method: 'DELETE' },
    ),
  addDeviceLink: (): Promise<InviteLink> =>
    call(`${ADMIN_API}/auth/passkeys/invite`, inviteLinkSchema, { method: 'POST' }),
  registerOptions: (inviteToken: string) =>
    call(`${ADMIN_API}/auth/register/options`, creationOptionsSchema, { method: 'POST', body: { inviteToken } }),
  registerVerify: (inviteToken: string, response: Record<string, unknown>, label: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/register/verify`, noContent, { method: 'POST', body: { inviteToken, response, label } }),
  loginOptions: () => call(`${ADMIN_API}/auth/login/options`, requestOptionsSchema, { method: 'POST' }),
  loginVerify: (response: Record<string, unknown>): Promise<undefined> =>
    call(`${ADMIN_API}/auth/login/verify`, noContent, { method: 'POST', body: { response } }),
  // E-mail login (demo plan D5, DECISIONS #199).
  methods: (signal?: AbortSignal): Promise<AuthMethods> =>
    call(`${ADMIN_API}/auth/methods`, authMethodsSchema, signal ? { signal } : {}),
  emailStart: (email: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/email/start`, noContent, { method: 'POST', body: { email } }),
  emailVerify: (email: string, code: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/email/verify`, noContent, { method: 'POST', body: { email, code } }),
  /** Accept an invite with e-mail instead of a passkey (DECISIONS #199 D5b). */
  inviteEmailStart: (inviteToken: string, email: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/invite/email/start`, noContent, { method: 'POST', body: { inviteToken, email } }),
  inviteEmailVerify: (inviteToken: string, code: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/invite/email/verify`, noContent, { method: 'POST', body: { inviteToken, code } }),
  /** Google sign-in (DECISIONS #199 D5d): sets the flow cookie, returns Google's consent URL to open. */
  googleStart: (purpose: 'login' | 'invite' | 'register', inviteToken?: string): Promise<{ url: string }> =>
    call(`${ADMIN_API}/auth/google/start`, googleStartResponseSchema, {
      method: 'POST',
      body: inviteToken === undefined ? { purpose } : { purpose, inviteToken },
    }),
  /** Masjid self-registration (DECISIONS #199 D5e, DECISIONS #201): prove the address, then send the short form. */
  registerEmailStart: (email: string, uiLocale: Locale): Promise<undefined> =>
    call(`${ADMIN_API}/auth/register/email/start`, noContent, { method: 'POST', body: { email, uiLocale } }),
  registerEmailVerify: (email: string, code: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/register/email/verify`, noContent, { method: 'POST', body: { email, code } }),
  registerStatus: (signal?: AbortSignal): Promise<RegisterStatus> =>
    call(`${ADMIN_API}/auth/register/status`, registerStatusSchema, signal ? { signal } : {}),
  register: (body: RegisterRequest): Promise<{ id: string }> =>
    call(`${ADMIN_API}/auth/register`, registerResponseSchema, { method: 'POST', body }),
  /** Step-up with an e-mail code: a masjid admin without a passkey (DECISIONS #199 D5c). */
  stepUpEmailStart: (): Promise<undefined> =>
    call(`${ADMIN_API}/auth/step-up/email/start`, noContent, { method: 'POST' }),
  stepUpEmailVerify: (code: string): Promise<undefined> =>
    renewing(call(`${ADMIN_API}/auth/step-up/email/verify`, noContent, { method: 'POST', body: { code } })),
  signInMethods: (signal?: AbortSignal): Promise<SignInMethods> =>
    call(`${ADMIN_API}/auth/sign-in-methods`, signInMethodsSchema, signal ? { signal } : {}),
  emailAddStart: (email: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/email/add/start`, noContent, { method: 'POST', body: { email } }),
  emailAddVerify: (code: string): Promise<undefined> =>
    call(`${ADMIN_API}/auth/email/add/verify`, noContent, { method: 'POST', body: { code } }),
  emailRemove: (): Promise<undefined> => call(`${ADMIN_API}/auth/email`, noContent, { method: 'DELETE' }),
  stepUpOptions: () => call(`${ADMIN_API}/auth/step-up/options`, requestOptionsSchema, { method: 'POST' }),
  stepUpVerify: (response: Record<string, unknown>): Promise<undefined> =>
    renewing(call(`${ADMIN_API}/auth/step-up/verify`, noContent, { method: 'POST', body: { response } })),
};
