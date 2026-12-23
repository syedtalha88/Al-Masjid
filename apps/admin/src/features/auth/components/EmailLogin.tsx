import { useTranslation } from '@mc/i18n/react';
import { Button, InfoNote, TextField } from '@mc/ui/components';
import { EnvelopeIcon } from '@mc/ui/icons';
import { useEffect, useRef } from 'react';

import type { EmailLogin as EmailLoginState } from '../hooks/use-email-login.ts';

export interface EmailLoginProps {
  readonly login: EmailLoginState;
  /**
   * `invite` (B1 invite landing, D5b): the code confirms a new address — "We sent…", "Create my login". `register`
   * (D5e): the code confirms the applicant's address — "Confirm e-mail".
   */
  readonly variant?: 'login' | 'invite' | 'register';
}

/** B1 Login — the e-mail way in (DECISIONS #199): address, then the 6-digit code. Renders only; the hook acts. */
export function EmailLogin({ login, variant = 'login' }: EmailLoginProps) {
  const { t } = useTranslation('admin');
  const invite = variant === 'invite' || variant === 'register';
  const submit = (event: { preventDefault(): void }) => {
    event.preventDefault();
    // Enter submits the form past the button's own busy state: a second one would mail or check the code twice.
    if (login.busy) return;
    void (login.step === 'email' ? login.send() : login.verify());
  };
  // The code field replaces the address field: the keyboard is ready for it, and the note above is read out.
  const form = useRef<HTMLFormElement>(null);
  const step = useRef(login.step);
  useEffect(() => {
    if (step.current === login.step) return;
    step.current = login.step;
    form.current?.querySelector('input')?.focus();
  }, [login.step]);
  const sent = invite
    ? t('account.emailCodeSent', { email: login.sentTo })
    : t('login.codeSent', { email: login.sentTo });
  return (
    <form ref={form} className="flex w-full flex-col gap-4 text-start" noValidate onSubmit={submit}>
      {/* There before the note, so the note is announced; `contents`: no gap while it is empty. */}
      <div role="status" className="contents">
        {login.step === 'code' ? <InfoNote>{sent}</InfoNote> : null}
      </div>
      {login.step === 'email' ? (
        <TextField
          label={t('login.emailLabel')}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          dir="ltr"
          value={login.email}
          error={login.error ?? undefined}
          onChange={(event) => {
            login.setEmail(event.target.value);
          }}
        />
      ) : (
        <TextField
          key="code"
          label={t('login.codeLabel')}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          dir="ltr"
          value={login.code}
          error={login.error ?? undefined}
          hint={invite ? t('invite.noMail') : t('login.noMail')}
          onChange={(event) => {
            login.setCode(event.target.value);
          }}
        />
      )}
      <Button type="submit" size="lg" fullWidth loading={login.busy} leadingIcon={<EnvelopeIcon />}>
        {login.step === 'email'
          ? t('login.sendCode')
          : variant === 'register'
            ? t('register.confirmEmail')
            : invite
              ? t('invite.create')
              : t('login.logInWithCode')}
      </Button>
      {login.step === 'code' ? (
        <div className="flex flex-col gap-1">
          <Button
            variant="ghost"
            fullWidth
            disabled={login.busy}
            onPress={() => {
              void login.send();
            }}
          >
            {t('login.resend')}
          </Button>
          <Button
            variant="ghost"
            fullWidth
            disabled={login.busy}
            onPress={() => {
              login.restart();
            }}
          >
            {t('login.otherEmail')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
