// E-mail login (demo plan D5, DECISIONS #199): address → "Send code" → 6-digit code → session. The server answers the
// same for every address, so the screen never says whether one belongs to an admin.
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

/** State and actions of the e-mail login (the component only renders). */
export function useEmailLogin(onDone: () => Promise<void>): EmailLogin {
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
        await authApi.emailStart(parsed.data);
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
        await authApi.emailVerify(sentTo, code);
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
