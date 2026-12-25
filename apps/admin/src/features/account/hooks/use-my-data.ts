// B21 "My data" (F84, 05 §4, DECISIONS #249): what the server keeps about the signed-in admin, and the request to delete
// the account. The request deletes nothing: the Super Admin gets it and handles it.
import { useTranslation } from '@mc/i18n/react';
import { useToast } from '@mc/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { authApi } from '../../auth/api/auth-api.ts';
import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';

export const MY_DATA_KEY = ['auth', 'my-data'] as const;

/** State and actions of the "My data" screen (the component only renders). */
export function useMyData() {
  const { t } = useTranslation('admin');
  const runWithStepUp = useStepUp();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const data = useQuery({ queryKey: MY_DATA_KEY, queryFn: ({ signal }) => authApi.myData(signal) });

  const refresh = () => queryClient.invalidateQueries({ queryKey: MY_DATA_KEY });
  const onError = (error: unknown) => {
    if (error instanceof StepUpCancelled) return;
    setConfirming(false); // a toast would lie below the dialog
    toast.show({ message: errorText(error), tone: 'error' });
    void refresh(); // refused, because the Super Admin finished it meanwhile: the screen says so
  };
  const request = useMutation({
    mutationFn: () => runWithStepUp(authApi.requestDeletion),
    onSuccess: async () => {
      setConfirming(false);
      toast.show({ message: t('myData.sent'), tone: 'success' });
      await refresh();
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: authApi.cancelDeletion,
    onSuccess: async () => {
      toast.show({ message: t('myData.kept'), tone: 'success' });
      await refresh();
    },
    onError,
  });

  return {
    data: data.data,
    error: data.isError && !data.data ? errorText(data.error) : null,
    retry: () => {
      void data.refetch();
    },
    confirming,
    ask: () => {
      setConfirming(true);
    },
    close: () => {
      setConfirming(false);
    },
    send: () => {
      request.mutate();
    },
    sending: request.isPending,
    keep: () => {
      cancel.mutate();
    },
    keeping: cancel.isPending,
  };
}
