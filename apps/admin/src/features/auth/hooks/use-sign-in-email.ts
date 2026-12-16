// B13 "E-mail login" (demo plan D5, DECISIONS #199): the signed-in masjid admin adds, changes or removes the address
// they log in with. Adding / removing needs the screen lock again (a new way in survives every logout); the address is
// proved with a code mailed to it.
import { useTranslation } from '@mc/i18n/react';
import { emailAddressSchema, emailCodeSchema } from '@mc/shared/contracts';
import { useToast } from '@mc/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { StepUpCancelled, useStepUp } from '../components/StepUpProvider.tsx';
import { useErrorText } from './use-session.ts';

export const SIGN_IN_METHODS_KEY = ['auth', 'sign-in-methods'] as const;
export type SignInEmailStep = 'closed' | 'address' | 'code';

/** State and actions of the "E-mail login" section (the component only renders). */
export function useSignInEmail() {
  const { t } = useTranslation('admin');
  const runWithStepUp = useStepUp();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const offered = useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: ({ signal }) => authApi.methods(signal),
    staleTime: Infinity,
  });
  const methods = useQuery({
    queryKey: SIGN_IN_METHODS_KEY,
    queryFn: ({ signal }) => authApi.signInMethods(signal),
  });
  const [step, setStep] = useState<SignInEmailStep>('closed');
  const [address, setAddress] = useState('');
  const [code, setCodeValue] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const failed = (failure: unknown) => {
    if (!(failure instanceof StepUpCancelled)) setError(errorText(failure));
  };
  const start = useMutation({
    mutationFn: (email: string) => runWithStepUp(() => authApi.emailAddStart(email)),
    onSuccess: (_result, email) => {
      setSentTo(email);
      setCodeValue('');
      setStep('code');
    },
    onError: failed,
  });
  const confirm = useMutation({
    mutationFn: authApi.emailAddVerify,
    onSuccess: async () => {
      setStep('closed');
      toast.show({ message: t('account.emailSaved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: SIGN_IN_METHODS_KEY });
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => runWithStepUp(authApi.emailRemove),
    onSuccess: async () => {
      setConfirmRemove(false);
      toast.show({ message: t('account.emailRemoved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: SIGN_IN_METHODS_KEY });
    },
    onError: (failure) => {
      setConfirmRemove(false);
      if (!(failure instanceof StepUpCancelled)) toast.show({ message: errorText(failure), tone: 'error' });
    },
  });

  return {
    /** The server can send mail (otherwise the section is hidden). */
    available: offered.data?.email === true,
    methods: methods.data,
    step,
    address,
    code,
    sentTo,
    error,
    confirmRemove,
    busy: start.isPending || confirm.isPending,
    removing: remove.isPending,
    open: () => {
      setAddress('');
      setError(null);
      setStep('address');
    },
    close: () => {
      setStep('closed');
    },
    setAddress,
    setCode: (value: string) => {
      setCodeValue(value.replace(/\D/g, '').slice(0, 6));
    },
    send: () => {
      setError(null);
      const parsed = emailAddressSchema.safeParse(address);
      if (parsed.success) start.mutate(parsed.data);
      else setError(t('login.emailInvalid'));
    },
    confirmCode: () => {
      setError(null);
      if (emailCodeSchema.safeParse(code).success) confirm.mutate(code);
      else setError(t('login.codeInvalid'));
    },
    askRemove: setConfirmRemove,
    remove: () => {
      remove.mutate();
    },
  };
}
