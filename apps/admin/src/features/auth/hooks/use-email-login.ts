// E-mail login (demo plan D5, DECISIONS #199): address → "Send code" → 6-digit code → session. The server answers the
// same for every address, so the screen never says whether one belongs to an admin. The invite screen (D5b) uses the
// same steps with its own two calls (the code proves the address, then the invite is accepted).
import { useTranslation } from '@mc/i18n/react';
import { emailAddressSchema, emailCodeSchema } from '@mc/shared/contracts';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useErrorText } from './use-session.ts';

export type EmailLoginStep = 'email' | 'code';

export interface EmailLogin {
  readonly step: EmailLoginStep;
  readonly email: string;
  readonly code: string;
  /** The normalized address the last code went to. */
  readonly sentTo: string;
  readonly busy: boolean;
  readonly error: string | null;
  setEmail(value: string): void;
  setCode(value: string): void;
  /** Sends (or re-sends) a code to the typed address. */
  send(): Promise<void>;
  /** Logs in with the code; `onDone` runs after the session cookie is set. */
  verify(): Promise<void>;
  /** Back to the address step. */
  restart(): void;
}

/** The two server calls behind the steps: mail a code to an address, then use the code. */
export interface EmailCodeCalls {
  start(email: string): Promise<unknown>;
  verify(email: string, code: string): Promise<unknown>;
}
const LOGIN_CALLS: EmailCodeCalls = { start: authApi.emailStart, verify: authApi.emailVerify };

/** State and actions of the e-mail login (the component only renders); `calls` defaults to the login endpoints. */
export function useEmailLogin(onDone: () => Promise<void>, calls: EmailCodeCalls = LOGIN_CALLS): EmailLogin {
  const { t } = useTranslation('admin');
  const errorText = useErrorText();
  const [step, setStep] = useState<EmailLoginStep>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return {
    step,
    email,
    code,
    sentTo,
    busy,
    error,
    setEmail,
    setCode: (value) => {
      setCode(value.replace(/\D/g, '').slice(0, 6));
    },
    send: async () => {
      const parsed = emailAddressSchema.safeParse(step === 'code' ? sentTo : email);
      if (!parsed.success) {
        setError(t('login.emailInvalid'));
        return;
      }
      await run(async () => {
        await calls.start(parsed.data);
        setSentTo(parsed.data);
        setCode('');
        setStep('code');
      });
    },
    verify: async () => {
      if (!emailCodeSchema.safeParse(code).success) {
        setError(t('login.codeInvalid'));
        return;
      }
      await run(async () => {
        await calls.verify(sentTo, code);
        await onDone();
      });
    },
    restart: () => {
      setStep('email');
      setCode('');
      setError(null);
    },
  };
}
