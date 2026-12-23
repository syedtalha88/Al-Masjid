import { isLocale } from '@mc/i18n';
import { useLocale, useTranslation } from '@mc/i18n/react';
import { ProblemError } from '@mc/shared/http';
import { Button, EmptyState, InfoNote, SkeletonText } from '@mc/ui/components';
import { EnvelopeIcon, FingerprintIcon, MasjidTile } from '@mc/ui/icons';
import { SuccessCheck } from '@mc/ui/motion';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useEmailLogin } from '../hooks/use-email-login.ts';
import { useGoogleSignIn } from '../hooks/use-google-sign-in.ts';
import { ME_KEY, useErrorText } from '../hooks/use-session.ts';
import { deviceLabel, registerWithInvite } from '../lib/flows.ts';
import { hasScreenLockPasskey, PasskeyError } from '../lib/passkey.ts';
import { EmailLogin } from './EmailLogin.tsx';
import { FlowLayout } from './FlowLayout.tsx';
import { LanguagePicker } from './LanguagePicker.tsx';

/** Reads the invite token from the URL fragment once and removes it from the address bar and history (04 R3). */
function useInviteToken(): string | null {
  const [token] = useState(() => {
    const value = window.location.hash.slice(1);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  });
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  return token;
}

export interface InviteFlowProps {
  /** Called after the passkey is registered and the session cookie set. */
  readonly onDone: () => void;
}

/**
 * B1 Invite landing: greeting with the admin's name, their masjid(s), language picker, one big "Create my login".
 * A masjid admin's new-login / recovery invite can also be accepted with an e-mail code instead of the screen lock
 * (DECISIONS #199 D5b) while the server can send mail. Every invalid link (unknown, used, expired, closed) shows the same
 * friendly message (04 R3); too many tries has its own, with "Try again".
 */
export function InviteFlow({ onDone }: InviteFlowProps) {
  const { t } = useTranslation('admin');
  const { t: tc } = useTranslation('common');
  const { locale, setLocale } = useLocale();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const token = useInviteToken();
  const invite = useQuery({
    queryKey: ['auth', 'invite', token],
    queryFn: ({ signal }) => authApi.invite(token ?? '', signal),
    enabled: token !== null,
    retry: (count, error) => !(error instanceof ProblemError) && count < 2,
    staleTime: Infinity,
  });
  const methods = useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: ({ signal }) => authApi.methods(signal),
    staleTime: Infinity,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [mode, setMode] = useState<'passkey' | 'email'>('passkey');
  const google = useGoogleSignIn(token ?? undefined);
  const email = useEmailLogin(
    async () => {
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      setDone(true);
    },
    {
      start: (address) => authApi.inviteEmailStart(token ?? '', address),
      verify: (_address, code) => authApi.inviteEmailVerify(token ?? '', code),
    },
  );

  // First view: the language the Super Admin chose for this admin.
  const appliedLocale = useRef(false);
  useEffect(() => {
    const preferred = invite.data?.uiLocale;
    if (appliedLocale.current || !preferred || !isLocale(preferred)) return;
    appliedLocale.current = true;
    if (preferred !== locale) void setLocale(preferred);
  }, [invite.data, locale, setLocale]);

  if (!token) {
    return (
      <FlowLayout>
        <EmptyState title={t('invite.missingTitle')} body={t('invite.missingBody')} className="my-auto" />
      </FlowLayout>
    );
  }
  if (invite.isPending) {
    return (
      <FlowLayout>
        <SkeletonText lines={4} />
      </FlowLayout>
    );
  }
  if (invite.isError) {
    const code = invite.error instanceof ProblemError ? invite.error.problem.code : undefined;
    const invalid = code === 'INVITE_INVALID';
    const limited = code === 'RATE_LIMITED'; // the link may be fine: never send the admin off for a new one
    return (
      <FlowLayout
        {...(invalid
          ? {}
          : {
              footer: (
                <Button
                  size="lg"
                  fullWidth
                  onPress={() => {
                    void invite.refetch();
                  }}
                >
                  {tc('appError.retry')}
                </Button>
              ),
            })}
      >
        <EmptyState
          title={invalid ? t('invite.invalidTitle') : limited ? t('invite.limitTitle') : tc('appError.title')}
          body={invalid ? t('invite.invalidBody') : limited ? t('invite.limitBody') : errorText(invite.error)}
          className="my-auto"
        />
      </FlowLayout>
    );
  }

  const { adminDisplayName, masjidNames, purpose, emailAllowed } = invite.data;
  const emailOffered = emailAllowed && methods.data?.email === true;
  const googleOffered = emailAllowed && methods.data?.google === true;
  if (done) {
    return (
      <FlowLayout view="done">
        <div className="my-auto flex flex-col items-center gap-4 text-center">
          <SuccessCheck title={t('invite.done')} onComplete={onDone} />
          <h1 className="type-title2 text-text">{t('invite.done')}</h1>
        </div>
      </FlowLayout>
    );
  }

  const create = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!(await hasScreenLockPasskey())) {
        setMessage(t('login.noScreenLock'));
        return;
      }
      await registerWithInvite(token, deviceLabel(navigator.userAgent, new Date(), locale));
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      setDone(true);
    } catch (error) {
      if (error instanceof PasskeyError) {
        setMessage(t(error.failure === 'cancelled' ? 'login.cancelled' : 'login.failed'));
      } else if (error instanceof ProblemError && error.problem.code === 'INVITE_INVALID') {
        setMessage(t('invite.invalidBody'));
      } else {
        setMessage(errorText(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FlowLayout
      view={mode}
      footer={
        mode === 'email' ? (
          <Button
            variant="ghost"
            fullWidth
            leadingIcon={<FingerprintIcon />}
            onPress={() => {
              setMode('passkey');
            }}
          >
            {t('invite.withScreenLock')}
          </Button>
        ) : (
          <>
            <Button
              size="lg"
              fullWidth
              loading={busy}
              leadingIcon={<FingerprintIcon />}
              onPress={() => {
                void create();
              }}
            >
              {purpose === 'add_device' ? t('invite.addDevice') : t('invite.create')}
            </Button>
            <p className="text-center type-footnote text-text-secondary">{t('login.screenLockHint')}</p>
            {emailOffered ? (
              <Button
                variant="outline"
                fullWidth
                leadingIcon={<EnvelopeIcon />}
                onPress={() => {
                  setMessage(null);
                  setMode('email');
                }}
              >
                {t('invite.withEmail')}
              </Button>
            ) : null}
            {googleOffered ? (
              <Button
                variant="outline"
                fullWidth
                loading={google.busy}
                onPress={() => {
                  setMessage(null);
                  void google.start();
                }}
              >
                {t('invite.withGoogle')}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col items-start gap-3">
          <MasjidTile size="lg" />
          <h1 className="type-large-title text-text">{t('invite.greeting', { name: adminDisplayName })}</h1>
          {purpose === 'add_device' ? (
            <p className="type-body text-text-secondary">{t('invite.addDeviceLead')}</p>
          ) : null}
          {purpose === 'recovery' ? <p className="type-body text-text-secondary">{t('invite.recoveryLead')}</p> : null}
        </div>
        {masjidNames.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="type-subhead-strong text-text-secondary">
              {t('invite.forMasjids', { count: masjidNames.length })}
            </h2>
            <ul className="flex flex-col gap-2">
              {masjidNames.map((name) => (
                <li key={name} className="flex items-center gap-3 rounded-md bg-surface p-3 shadow-e1">
                  <MasjidTile />
                  <span className="type-headline text-text" dir="auto">
                    {name}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {mode === 'email' ? (
          <section className="flex flex-col gap-4">
            <p className="type-body text-text-secondary">{t('invite.emailLead')}</p>
            <EmailLogin login={email} variant="invite" />
          </section>
        ) : (
          <>
            <LanguagePicker name="invite-language" />
            <div aria-live="polite">
              {(message ?? google.error) ? <InfoNote>{message ?? google.error}</InfoNote> : null}
            </div>
          </>
        )}
      </div>
    </FlowLayout>
  );
}
