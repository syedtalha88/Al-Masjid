import { useTranslation } from '@mc/i18n/react';
import { Button, InfoNote, Sheet, TextField } from '@mc/ui/components';
import { EnvelopeIcon } from '@mc/ui/icons';

import { useEmailStepUp } from '../hooks/use-email-step-up.ts';

export interface EmailStepUpSheetProps {
  readonly open: boolean;
  /** The admin's sign-in address (shown so they know which inbox to open). */
  readonly email: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}

/**
 * "Confirm it's you" for a masjid admin without a passkey (DECISIONS #199 D5c): "Send code" mails a 6-digit code to
 * the sign-in address, then the code confirms. Renders only; the hook acts. Mount it with a fresh `key` per step-up.
 */
export function EmailStepUpSheet({ open, email, onDone, onClose }: EmailStepUpSheetProps) {
  const { t } = useTranslation('admin');
  const { t: ts } = useTranslation('super');
  const state = useEmailStepUp(onDone);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={ts('stepUp.title')}
      footer={
        <Button
          size="lg"
          fullWidth
          loading={state.busy}
          leadingIcon={<EnvelopeIcon />}
          onPress={() => {
            void (state.step === 'send' ? state.send() : state.verify());
          }}
        >
          {state.step === 'send' ? t('login.sendCode') : ts('stepUp.confirm')}
        </Button>
      }
    >
      {state.step === 'send' ? (
        <div className="flex flex-col gap-4">
          <p className="type-body text-text-secondary">{t('account.stepUpEmailLead', { email })}</p>
          <div aria-live="polite">{state.error ? <InfoNote>{state.error}</InfoNote> : null}</div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <InfoNote>{t('account.emailCodeSent', { email })}</InfoNote>
          <TextField
            label={t('login.codeLabel')}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            dir="ltr"
            value={state.code}
            error={state.error ?? undefined}
            hint={t('invite.noMail')}
            onChange={(event) => {
              state.setCode(event.target.value);
            }}
          />
          <Button
            variant="ghost"
            fullWidth
            disabled={state.busy}
            onPress={() => {
              void state.send();
            }}
          >
            {t('login.resend')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
