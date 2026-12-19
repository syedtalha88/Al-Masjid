import { useTranslation } from '@mc/i18n/react';
import { ProblemError } from '@mc/shared/http';
import { Dialog } from '@mc/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useCallback, useMemo, useRef, useState } from 'react';

import { authApi, SIGN_IN_METHODS_KEY } from '../api/auth-api.ts';
import { stepUp } from '../lib/flows.ts';
import { PasskeyError } from '../lib/passkey.ts';
import { EmailStepUpSheet } from './EmailStepUpSheet.tsx';

/** Runs a ★ action; when the server asks for a step-up, confirms with the screen lock and retries once. */
export type RunWithStepUp = <T>(action: () => Promise<T>) => Promise<T>;

const StepUpContext = createContext<RunWithStepUp | null>(null);

/** Thrown when the admin closes the "Confirm it's you" dialog. */
export class StepUpCancelled extends Error {
  override readonly name = 'StepUpCancelled';
}

const isStepUpRequired = (error: unknown) => error instanceof ProblemError && error.problem.code === 'STEP_UP_REQUIRED';

/**
 * ★ actions and adding a passkey (04 §3, 03 §1): the server answers `STEP_UP_REQUIRED` when the last passkey confirmation is older than
 * 5 minutes. Browsers (Safari) only allow the passkey prompt right after a tap, and the tap that started the action
 * was used up by the request — so a small dialog asks for one more tap, which runs the step-up and then the action
 * again. A masjid admin without a passkey confirms with a code mailed to their sign-in address instead
 * (DECISIONS #199 D5c); the server refuses that way to anyone who has a passkey.
 */
export function StepUpProvider({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation('super');
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The e-mail step-up: the address, and a fresh key per attempt (the sheet starts at "Send code"). */
  const [emailStepUp, setEmailStepUp] = useState<{ readonly email: string; readonly attempt: number } | null>(null);
  const attempts = useRef(0);
  const pending = useRef<{ resolve: () => void; reject: (error: unknown) => void } | null>(null);

  const confirm = useCallback(async () => {
    // Which way in: fresh, because a passkey may have been added or removed a moment ago. Unknown → the screen lock.
    const methods = await queryClient
      .query({
        queryKey: SIGN_IN_METHODS_KEY,
        queryFn: ({ signal }) => authApi.signInMethods(signal),
        staleTime: 0,
      })
      .catch(() => null);
    if (methods && methods.passkeys === 0 && methods.email !== null) {
      attempts.current += 1;
      setEmailStepUp({ email: methods.email, attempt: attempts.current });
    } else {
      setOpen(true);
      setFailed(false);
    }
    return new Promise<void>((resolve, reject) => {
      pending.current = { resolve, reject };
    });
  }, [queryClient]);

  const run = useCallback<RunWithStepUp>(
    async (action) => {
      try {
        return await action();
      } catch (error) {
        if (!isStepUpRequired(error)) throw error;
        await confirm();
        return action();
      }
    },
    [confirm],
  );
  const value = useMemo(() => run, [run]);

  return (
    <StepUpContext value={value}>
      {children}
      {emailStepUp ? (
        <EmailStepUpSheet
          key={emailStepUp.attempt}
          open
          email={emailStepUp.email}
          onDone={() => {
            setEmailStepUp(null);
            pending.current?.resolve();
            pending.current = null;
          }}
          onClose={() => {
            setEmailStepUp(null);
            pending.current?.reject(new StepUpCancelled());
            pending.current = null;
          }}
        />
      ) : null}
      <Dialog
        open={open}
        title={t('stepUp.title')}
        body={failed ? t('stepUp.failed') : t('stepUp.body')}
        confirmLabel={t('stepUp.confirm')}
        loading={busy}
        onClose={() => {
          setOpen(false);
          pending.current?.reject(new StepUpCancelled());
          pending.current = null;
        }}
        onConfirm={() => {
          setBusy(true);
          stepUp().then(
            () => {
              setBusy(false);
              setOpen(false);
              pending.current?.resolve();
              pending.current = null;
            },
            (error: unknown) => {
              setBusy(false);
              setFailed(true);
              if (!(error instanceof PasskeyError)) {
                setOpen(false);
                pending.current?.reject(error);
                pending.current = null;
              }
            },
          );
        }}
      />
    </StepUpContext>
  );
}

/** The step-up action runner (inside a <StepUpProvider>: the Super Admin screens, the account screen). */
export function useStepUp(): RunWithStepUp {
  const run = use(StepUpContext);
  if (!run) throw new Error('useStepUp() must be used inside <StepUpProvider>');
  return run;
}
