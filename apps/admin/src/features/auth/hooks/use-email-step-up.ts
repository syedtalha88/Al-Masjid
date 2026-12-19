// Step-up with an e-mail code (demo plan D5c, DECISIONS #199): a masjid admin without a passkey confirms a sensitive
// action with a 6-digit code mailed to their sign-in address. "Send code" → code → the server rotates the session and
// opens the 5-minute window; the provider then runs the action again.
import { useTranslation } from '@mc/i18n/react';
import { emailCodeSchema } from '@mc/shared/contracts';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useErrorText } from './use-session.ts';

export type EmailStepUpStep = 'send' | 'code';

export interface EmailStepUp {
  readonly step: EmailStepUpStep;
  readonly code: string;
  readonly busy: boolean;
  readonly error: string | null;
  setCode(value: string): void;
  /** Mails (or re-mails) a code to the admin's sign-in address. */
  send(): Promise<void>;
  /** Confirms with the code; `onDone` runs once the window is open. */
  verify(): Promise<void>;
}

/** State and actions of the e-mail step-up sheet (the component only renders). */
export function useEmailStepUp(onDone: () => void): EmailStepUp {
  const { t } = useTranslation('admin');
  const errorText = useErrorText();
  const [step, setStep] = useState<EmailStepUpStep>('send');
  const [code, setCode] = useState('');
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
    code,
    busy,
    error,
    setCode: (value) => {
      setCode(value.replace(/\D/g, '').slice(0, 6));
    },
    send: () =>
      run(async () => {
        await authApi.stepUpEmailStart();
        setCode('');
        setStep('code');
      }),
    verify: async () => {
      if (!emailCodeSchema.safeParse(code).success) {
        setError(t('login.codeInvalid'));
        return;
      }
      await run(async () => {
        await authApi.stepUpEmailVerify(code);
        onDone();
      });
    },
  };
}
