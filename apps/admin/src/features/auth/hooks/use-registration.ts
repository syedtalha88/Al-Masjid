// Masjid self-registration (demo plan D5e, DECISIONS #199, DECISIONS #201): prove the address (e-mail code or Google), fill the
// short form, done. The server keeps the proved address behind a 30-minute cookie; this hook only orchestrates the
// three screens and turns the form into the request the server validates again.
import { findMapUrl } from '@mc/domain/geo';
import { useLocale, useTranslation } from '@mc/i18n/react';
import { type ApplicantRole, indianMobileSchema, MAP_URL_REGEX, type RegisterRequest } from '@mc/shared/contracts';
import { ProblemError } from '@mc/shared/http';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useErrorText } from './use-session.ts';

export const REGISTER_STATUS_KEY = ['auth', 'register', 'status'] as const;

export interface RegisterForm {
  masjidName: string;
  area: string;
  city: string;
  state: string;
  address: string;
  mapUrl: string;
  applicantName: string;
  applicantRole: ApplicantRole | null;
  phone: string;
  note: string;
}

const EMPTY: RegisterForm = {
  masjidName: '',
  area: '',
  city: '',
  state: '',
  address: '',
  mapUrl: '',
  applicantName: '',
  applicantRole: null,
  phone: '',
  note: '',
};

/**
 * The map link out of what was pasted: a phone's Share button copies the place's name and address before the link
 * (DECISIONS #211). Text without a link is returned trimmed (and then refused by the check).
 */
export function mapLinkOf(text: string): string {
  return findMapUrl(text) ?? text.trim();
}

export type RegisterFieldErrors = Partial<Record<keyof RegisterForm, string>>;

/** Field checks in the admin's words (the server checks the same again). */
export function checkRegisterForm(
  form: RegisterForm,
  words: { readonly required: string; readonly mapUrl: string; readonly phone: string },
): RegisterFieldErrors {
  const errors: RegisterFieldErrors = {};
  for (const key of ['masjidName', 'city', 'state', 'applicantName'] as const) {
    if (!form[key].trim()) errors[key] = words.required;
  }
  if (!form.applicantRole) errors.applicantRole = words.required;
  if (form.mapUrl.trim() && !MAP_URL_REGEX.test(mapLinkOf(form.mapUrl))) errors.mapUrl = words.mapUrl;
  if (!indianMobileSchema.safeParse(form.phone).success) errors.phone = words.phone;
  return errors;
}

/** The three screens: prove the address, the form, sent. */
export type RegisterStep = 'prove' | 'form' | 'sent';

/** State and actions of the registration flow (the component only renders). */
export function useRegistration() {
  const { t } = useTranslation('admin');
  const { locale } = useLocale();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: REGISTER_STATUS_KEY,
    queryFn: ({ signal }) => authApi.registerStatus(signal),
    retry: 1,
  });
  const [form, setForm] = useState<RegisterForm>(EMPTY);
  const [errors, setErrors] = useState<RegisterFieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const email = status.data?.email ?? null;
  const step: RegisterStep = sentTo ? 'sent' : email ? 'form' : 'prove';

  return {
    status,
    step,
    email,
    sentTo,
    form,
    errors,
    busy,
    error,
    set: <K extends keyof RegisterForm>(key: K, value: RegisterForm[K]) => {
      setForm((current) => ({ ...current, [key]: value }));
      setErrors((current) => ({ ...current, [key]: undefined }));
    },
    /** After the e-mail code: the server now holds the proved address. */
    proved: async () => {
      await queryClient.invalidateQueries({ queryKey: REGISTER_STATUS_KEY });
    },
    submit: async () => {
      const found = checkRegisterForm(form, {
        required: t('register.required'),
        mapUrl: t('register.mapUrlInvalid'),
        phone: t('register.phoneInvalid'),
      });
      setErrors(found);
      if (Object.keys(found).length > 0 || !form.applicantRole) return;
      const body: RegisterRequest = {
        masjidName: form.masjidName.trim(),
        area: form.area.trim(),
        city: form.city.trim(),
        state: form.state.trim(),
        address: form.address.trim(),
        ...(form.mapUrl.trim() ? { mapUrl: mapLinkOf(form.mapUrl) } : {}),
        applicantName: form.applicantName.trim(),
        applicantRole: form.applicantRole,
        phone: form.phone,
        uiLocale: locale,
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      };
      setBusy(true);
      setError(null);
      try {
        await authApi.register(body);
        setSentTo(email);
      } catch (failure) {
        if (failure instanceof ProblemError && failure.problem.code === 'REGISTRATION_EXPIRED') {
          // The 30 minutes ran out: prove the address again (the typed form stays).
          await queryClient.invalidateQueries({ queryKey: REGISTER_STATUS_KEY });
        }
        setError(errorText(failure));
      } finally {
        setBusy(false);
      }
    },
  };
}
