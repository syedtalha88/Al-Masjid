import { useLocale, useTranslation } from '@mc/i18n/react';
import { Button, InfoNote, RadioCardGroup, SectionHeader, SkeletonText, TextArea, TextField } from '@mc/ui/components';
import { EnvelopeIcon, MasjidTile } from '@mc/ui/icons';
import { SuccessCheck } from '@mc/ui/motion';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useEmailLogin } from '../hooks/use-email-login.ts';
import { takeGoogleOutcome, useGoogleOutcomeText, useGoogleSignIn } from '../hooks/use-google-sign-in.ts';
import { useRegistration } from '../hooks/use-registration.ts';
import { EmailLogin } from './EmailLogin.tsx';
import { FlowLayout } from './FlowLayout.tsx';
import { LanguagePicker } from './LanguagePicker.tsx';

const toLogin = () => {
  window.location.assign('/');
};

/**
 * B1b "Register your masjid" (demo plan D5e, DECISIONS #199, DECISIONS #201): confirm an e-mail address (code, or Google when the
 * server offers it), then a short form — masjid, area, map link, your name and role, mobile — then "Request sent". The
 * masjid goes live only after the Super Admin checks it; the applicant then logs in with the confirmed address.
 */
export function RegisterFlow() {
  const { t } = useTranslation('admin');
  const { t: te } = useTranslation('errors');
  const { locale } = useLocale();
  const registration = useRegistration();
  const [googleOutcome] = useState(takeGoogleOutcome);
  const googleOutcomeText = useGoogleOutcomeText();
  const google = useGoogleSignIn({ register: true });
  const methods = useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: ({ signal }) => authApi.methods(signal),
    staleTime: Infinity,
    retry: false,
  });
  const email = useEmailLogin(registration.proved, {
    start: (address) => authApi.registerEmailStart(address, locale),
    verify: authApi.registerEmailVerify,
  });

  // Only the first answer is waited for: a later question (the applicant is back from the mail app) keeps the screen.
  if (!registration.status.isFetched) {
    return (
      <FlowLayout>
        <SkeletonText lines={4} />
      </FlowLayout>
    );
  }

  if (registration.step === 'sent') {
    return (
      <FlowLayout
        view={registration.step}
        footer={
          <Button size="lg" fullWidth onPress={toLogin}>
            {t('register.backToLogin')}
          </Button>
        }
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <SuccessCheck title={t('register.doneTitle')} />
          <h1 className="type-title2 text-text">{t('register.doneTitle')}</h1>
          <p className="type-body text-text-secondary">
            {t('register.doneBody', { email: registration.sentTo ?? '' })}
          </p>
        </div>
      </FlowLayout>
    );
  }

  if (registration.step === 'prove') {
    const outcome =
      google.error ??
      (googleOutcome === 'taken' ? t('register.taken') : googleOutcome ? googleOutcomeText(googleOutcome) : null);
    return (
      <FlowLayout
        view={registration.step}
        footer={
          <>
            {methods.data?.google ? (
              <Button
                variant="outline"
                fullWidth
                loading={google.busy}
                onPress={() => {
                  void google.start();
                }}
              >
                {t('register.withGoogle')}
              </Button>
            ) : null}
            <Button variant="ghost" fullWidth onPress={toLogin}>
              {t('register.backToLogin')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <MasjidTile size="lg" />
          <h1 className="type-large-title text-text">{t('register.title')}</h1>
          <p className="type-body text-text-secondary">{t('register.lead')}</p>
          <LanguagePicker name="register-language" />
          <div aria-live="polite" className="w-full">
            {outcome ? <InfoNote className="text-start">{outcome}</InfoNote> : null}
          </div>
          {methods.data?.email === false ? (
            <InfoNote className="text-start">{te('SERVICE_UNAVAILABLE')}</InfoNote>
          ) : (
            <EmailLogin login={email} variant="register" />
          )}
        </div>
      </FlowLayout>
    );
  }

  const { form, errors, set } = registration;
  return (
    <FlowLayout
      view={registration.step}
      footer={
        <Button
          size="lg"
          fullWidth
          loading={registration.busy}
          onPress={() => {
            void registration.submit();
          }}
        >
          {t('register.send')}
        </Button>
      }
    >
      <form
        className="flex flex-col gap-4 text-start"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void registration.submit();
        }}
      >
        <h1 className="type-title2 text-text">{t('register.formTitle')}</h1>
        <InfoNote>
          <span className="inline-flex items-center gap-2">
            <EnvelopeIcon size={18} />
            <span dir="ltr">{t('register.confirmed', { email: registration.email ?? '' })}</span>
          </span>
        </InfoNote>
        <TextField
          label={t('register.masjidName')}
          maxLength={120}
          value={form.masjidName}
          error={errors.masjidName}
          onChange={(event) => {
            set('masjidName', event.target.value);
          }}
        />
        <TextField
          label={t('register.area')}
          maxLength={80}
          value={form.area}
          onChange={(event) => {
            set('area', event.target.value);
          }}
        />
        <TextField
          label={t('register.city')}
          maxLength={80}
          value={form.city}
          error={errors.city}
          onChange={(event) => {
            set('city', event.target.value);
          }}
        />
        <TextField
          label={t('register.state')}
          maxLength={80}
          value={form.state}
          error={errors.state}
          onChange={(event) => {
            set('state', event.target.value);
          }}
        />
        <TextArea
          label={t('register.address')}
          maxLength={300}
          value={form.address}
          onChange={(event) => {
            set('address', event.target.value.replace(/\s*\n\s*/g, ', '));
          }}
        />
        <TextField
          label={t('register.mapUrl')}
          optional
          type="url"
          inputMode="url"
          dir="ltr"
          maxLength={500}
          hint={t('register.mapUrlHint')}
          value={form.mapUrl}
          error={errors.mapUrl}
          onChange={(event) => {
            set('mapUrl', event.target.value);
          }}
        />
        <SectionHeader title={t('register.yourRole')} />
        <RadioCardGroup
          legend={t('register.yourRole')}
          hideLegend
          name="applicant-role"
          value={form.applicantRole}
          onChange={(value) => {
            set('applicantRole', value);
          }}
          options={[
            { value: 'imam', title: t('register.roleImam') },
            { value: 'mutawalli', title: t('register.roleMutawalli') },
            { value: 'committee', title: t('register.roleCommittee') },
            { value: 'other', title: t('register.roleOther') },
          ]}
        />
        {errors.applicantRole ? (
          <p role="alert" className="type-footnote text-danger">
            {errors.applicantRole}
          </p>
        ) : null}
        <TextField
          label={t('register.yourName')}
          autoComplete="name"
          maxLength={80}
          value={form.applicantName}
          error={errors.applicantName}
          onChange={(event) => {
            set('applicantName', event.target.value);
          }}
        />
        <TextField
          label={t('register.phone')}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          dir="ltr"
          maxLength={20}
          hint={t('register.phoneHint')}
          value={form.phone}
          error={errors.phone}
          onChange={(event) => {
            set('phone', event.target.value);
          }}
        />
        <TextArea
          label={t('register.note')}
          optional
          maxLength={500}
          value={form.note}
          onChange={(event) => {
            set('note', event.target.value);
          }}
        />
        <div aria-live="polite">
          {registration.error ? <InfoNote className="text-start">{registration.error}</InfoNote> : null}
        </div>
      </form>
    </FlowLayout>
  );
}
