import { useTranslation } from '@mc/i18n/react';
import { Button, Dialog, InfoNote, ListRow, SectionHeader, Sheet, SkeletonText, TextField } from '@mc/ui/components';
import { EnvelopeIcon } from '@mc/ui/icons';

import { useSignInEmail } from '../hooks/use-sign-in-email.ts';

/** B13 "E-mail login" (DECISIONS #199): masjid admins only, and only while the server can send mail. */
export function SignInEmailSection() {
  const { t } = useTranslation('admin');
  const state = useSignInEmail();
  if (!state.available) return null;
  const email = state.methods?.email ?? null;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t('account.emailTitle')} />
      <p className="type-footnote text-text-secondary">{t('account.emailLead')}</p>
      {state.methods ? (
        <div className="rounded-md bg-surface shadow-e1">
          <ListRow
            className="px-4"
            leading={<EnvelopeIcon />}
            title={email ? <span dir="ltr">{email}</span> : t('account.emailNone')}
          />
        </div>
      ) : (
        <SkeletonText lines={1} />
      )}
      <Button variant="outline" fullWidth leadingIcon={<EnvelopeIcon />} onPress={state.open}>
        {email ? t('account.emailChange') : t('account.emailAdd')}
      </Button>
      {email ? (
        <Button
          variant="ghost"
          fullWidth
          onPress={() => {
            state.askRemove(true);
          }}
        >
          {t('account.emailRemove')}
        </Button>
      ) : null}

      <Sheet
        open={state.step !== 'closed'}
        onClose={state.close}
        title={email ? t('account.emailChange') : t('account.emailAdd')}
        footer={
          <Button
            size="lg"
            fullWidth
            loading={state.busy}
            onPress={state.step === 'address' ? state.send : state.confirmCode}
          >
            {state.step === 'address' ? t('login.sendCode') : t('account.emailConfirm')}
          </Button>
        }
      >
        {state.step === 'address' ? (
          <TextField
            label={t('login.emailLabel')}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            dir="ltr"
            value={state.address}
            error={state.error ?? undefined}
            onChange={(event) => {
              state.setAddress(event.target.value);
            }}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <InfoNote>{t('account.emailCodeSent', { email: state.sentTo })}</InfoNote>
            <TextField
              label={t('login.codeLabel')}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              dir="ltr"
              value={state.code}
              error={state.error ?? undefined}
              onChange={(event) => {
                state.setCode(event.target.value);
              }}
            />
          </div>
        )}
      </Sheet>

      <Dialog
        open={state.confirmRemove}
        onClose={() => {
          state.askRemove(false);
        }}
        title={t('account.emailRemove')}
        body={t('account.emailRemoveConfirm')}
        confirmLabel={t('account.emailRemove')}
        destructive
        loading={state.removing}
        onConfirm={state.remove}
      />
    </section>
  );
}
