import { useTranslation } from '@mc/i18n/react';
import { Button, InfoNote } from '@mc/ui/components';
import { EnvelopeIcon, FingerprintIcon, MasjidTile } from '@mc/ui/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useEmailLogin } from '../hooks/use-email-login.ts';
import { takeGoogleOutcome, useGoogleOutcomeText, useGoogleSignIn } from '../hooks/use-google-sign-in.ts';
import { ME_KEY, takeSessionEnded, useErrorText } from '../hooks/use-session.ts';
import { signIn } from '../lib/flows.ts';
import { hasScreenLockPasskey, PasskeyError } from '../lib/passkey.ts';
import { EmailLogin } from './EmailLogin.tsx';
import { FlowLayout } from './FlowLayout.tsx';

/**
 * B1 Login: logo, one big "Log in" button (discoverable passkey — no username), plain-language errors. When the server
 * offers it (`GET /auth/methods`), "Log in with e-mail" switches to the code flow (DECISIONS #199).
 */
export function LoginScreen() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const [ended] = useState(takeSessionEnded);
  const [googleOutcome] = useState(takeGoogleOutcome);
  const googleOutcomeText = useGoogleOutcomeText();
  const google = useGoogleSignIn();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<'passkey' | 'email'>('passkey');
  const methods = useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: ({ signal }) => authApi.methods(signal),
    staleTime: Infinity,
    retry: false,
  });
  const email = useEmailLogin(async () => {
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
  });

  const logIn = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!(await hasScreenLockPasskey())) {
        setMessage(t('login.noScreenLock'));
        return;
      }
      await signIn();
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
    } catch (error) {
      if (error instanceof PasskeyError) {
        setMessage(t(error.failure === 'cancelled' ? 'login.cancelled' : 'login.failed'));
      } else {
        setMessage(errorText(error));
      }
    } finally {
      setBusy(false);
    }
  };

  const shown =
    message ??
    google.error ??
    (googleOutcome ? googleOutcomeText(googleOutcome) : null) ??
    (ended ? t('login.sessionEnded') : null);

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
            {t('login.withScreenLock')}
          </Button>
        ) : (
          <>
            <Button
              size="lg"
              fullWidth
              loading={busy}
              leadingIcon={<FingerprintIcon />}
              onPress={() => {
                void logIn();
              }}
            >
              {t('login.button')}
            </Button>
            <p className="text-center type-footnote text-text-secondary">{t('login.screenLockHint')}</p>
            {methods.data?.email ? (
              <Button
                variant="outline"
                fullWidth
                leadingIcon={<EnvelopeIcon />}
                onPress={() => {
                  setMessage(null);
                  setMode('email');
                }}
              >
                {t('login.withEmail')}
              </Button>
            ) : null}
            {methods.data?.google ? (
              <Button
                variant="outline"
                fullWidth
                loading={google.busy}
                onPress={() => {
                  setMessage(null);
                  void google.start();
                }}
              >
                {t('login.withGoogle')}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <MasjidTile size="lg" />
        <h1 className="type-large-title text-text">{t('login.title')}</h1>
        <p className="type-body text-text-secondary">{t(mode === 'email' ? 'login.emailLead' : 'login.lead')}</p>
        {mode === 'email' ? (
          <EmailLogin login={email} />
        ) : (
          <div aria-live="polite" className="w-full">
            {shown ? <InfoNote className="text-start">{shown}</InfoNote> : null}
          </div>
        )}
      </div>
      <p className="text-center type-footnote text-text-tertiary">{t('login.trouble')}</p>
      {mode === 'passkey' ? (
        <Button
          variant="ghost"
          fullWidth
          onPress={() => {
            window.location.assign('/register');
          }}
        >
          {t('register.entry')}
        </Button>
      ) : null}
    </FlowLayout>
  );
}
