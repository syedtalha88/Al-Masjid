import { useTranslation } from '@mc/i18n/react';
import type { AuthMethods } from '@mc/shared/contracts';
import { Button, InfoNote, SkeletonText } from '@mc/ui/components';
import { EnvelopeIcon, FingerprintIcon, MasjidTile } from '@mc/ui/icons';
import { ErrorBoundary } from '@mc/ui/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';

import { takeGoogleOutcome, useGoogleOutcomeText, useGoogleSignIn } from '../hooks/use-google-sign-in.ts';
import { ME_KEY, takeSessionEnded, useErrorText } from '../hooks/use-session.ts';
import { signIn } from '../lib/flows.ts';
import { hasScreenLockPasskey, PasskeyError } from '../lib/passkey.ts';
import { FlowLayout } from './FlowLayout.tsx';
import { SupportLink } from './SupportLink.tsx';

/** The e-mail steps load when they are asked for (T9.3, DECISIONS #206). */
const EmailLoginForm = lazy(() =>
  import('./EmailLoginForm.tsx').then((module) => ({ default: module.EmailLoginForm })),
);

export interface LoginScreenProps {
  /** The other sign-in ways this server offers, and the team's number; `undefined` when it gave no answer. */
  readonly methods: AuthMethods | undefined;
}

/**
 * B1 Login: logo, one big "Log in" button (discoverable passkey — no username), plain-language errors. When the server
 * offers it (`methods`), "Log in with e-mail" switches to the code flow (DECISIONS #199).
 */
export function LoginScreen({ methods }: LoginScreenProps) {
  const { t } = useTranslation('admin');
  const { t: te } = useTranslation('errors');
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const [ended] = useState(takeSessionEnded);
  const [googleOutcome] = useState(takeGoogleOutcome);
  const googleOutcomeText = useGoogleOutcomeText();
  const google = useGoogleSignIn();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<'passkey' | 'email'>('passkey');
  const [emailOpened, setEmailOpened] = useState(false);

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
            <p className="min-h-[2lh] text-center type-footnote text-text-secondary">{t('login.screenLockHint')}</p>
            {methods?.email ? (
              <Button
                variant="outline"
                fullWidth
                leadingIcon={<EnvelopeIcon />}
                onPress={() => {
                  setMessage(null);
                  setEmailOpened(true);
                  setMode('email');
                }}
              >
                {t('login.withEmail')}
              </Button>
            ) : null}
            {methods?.google ? (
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
        {/* Stays once opened, only hidden: a look at the other way in must not lose a code that was already sent. */}
        {emailOpened ? (
          <div className="w-full" hidden={mode !== 'email'}>
            <ErrorBoundary fallback={() => <InfoNote className="text-start">{te('NETWORK')}</InfoNote>}>
              <Suspense fallback={<SkeletonText lines={3} className="w-full" />}>
                <EmailLoginForm
                  onDone={async () => {
                    await queryClient.invalidateQueries({ queryKey: ME_KEY });
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : null}
        {mode === 'email' ? null : (
          <div aria-live="polite" className="w-full">
            {shown ? <InfoNote className="text-start">{shown}</InfoNote> : null}
          </div>
        )}
      </div>
      {methods?.supportWhatsapp ? (
        <SupportLink number={methods.supportWhatsapp} label={t('login.trouble')} twoLines />
      ) : (
        // Room for two lines here and in the hint above: with the phone's own letters, until ours have loaded, a text can
        // need one line more or less, and everything above it would move (DECISIONS #239).
        <p className="flex min-h-[2lh] items-end justify-center text-center type-footnote text-text-tertiary">
          {t('login.trouble')}
        </p>
      )}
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
