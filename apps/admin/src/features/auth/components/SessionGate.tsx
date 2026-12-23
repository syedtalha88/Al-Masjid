import { useTranslation } from '@mc/i18n/react';
import { Button, EmptyState, SkeletonText } from '@mc/ui/components';
import { ErrorBoundary } from '@mc/ui/navigation';
import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react';

import { useAuthMethods } from '../hooks/use-auth-methods.ts';
import { isSignedOut, MeContext, useErrorText, useMe } from '../hooks/use-session.ts';
import { takeInviteToken } from '../lib/invite-token.ts';
import { FlowLayout } from './FlowLayout.tsx';
import { LoginScreen } from './LoginScreen.tsx';

// Seen once per admin, or once a year: not part of every start (T9.3, DECISIONS #206).
const loadInvite = () => import('./InviteFlow.tsx').then((module) => ({ default: module.InviteFlow }));
const loadRegister = () => import('./RegisterFlow.tsx').then((module) => ({ default: module.RegisterFlow }));
const loadUndertaking = () =>
  import('./UndertakingScreen.tsx').then((module) => ({ default: module.UndertakingScreen }));

interface LazyFlowProps<P> {
  readonly load: () => Promise<{ readonly default: ComponentType<P> }>;
  readonly children: (Flow: ComponentType<P>) => ReactNode;
}

/**
 * A flow whose code loads when it is needed. If that fails (no network), "Try again" asks for the code again, without a
 * reload: the token of an invite link is only in memory.
 */
function LazyFlow<P>({ load, children }: LazyFlowProps<P>) {
  // `lazy` remembers a failure for good, so each try gets its own. A new component type also starts the flow afresh.
  const [Flow, setFlow] = useState<ComponentType<P>>(() => lazy(load));
  return (
    <ErrorBoundary
      fallback={({ reset }) => (
        <FlowFailed
          onRetry={() => {
            setFlow(() => lazy(load));
            reset();
          }}
        />
      )}
    >
      <Suspense fallback={<FlowPending />}>{children(Flow)}</Suspense>
    </ErrorBoundary>
  );
}

function FlowFailed({ message, onRetry }: { readonly message?: string; readonly onRetry: () => void }) {
  const { t } = useTranslation('common');
  return (
    <FlowLayout
      footer={
        <Button size="lg" fullWidth onPress={onRetry}>
          {t('appError.retry')}
        </Button>
      }
    >
      <EmptyState title={t('appError.title')} body={message ?? t('appError.body')} className="my-auto" />
    </FlowLayout>
  );
}

/** What shows while the session is checked or a flow's code loads. */
function FlowPending() {
  return (
    <FlowLayout>
      <SkeletonText lines={5} />
    </FlowLayout>
  );
}

/**
 * Decides what the admin app shows (T1.10): an invite link → the invite flow; no session → Login (with "you were
 * logged out" after an expiry); the current undertaking not accepted → Undertaking; otherwise the app, with the
 * signed-in admin in context. The server enforces all of this too (401 / UNDERTAKING_REQUIRED) — this only spares
 * the admin screens they cannot use.
 */
export function SessionGate({ children }: { readonly children: ReactNode }) {
  const [onInvite] = useState(() => window.location.pathname === '/invite');
  // Here and not in the flow: the token leaves the address bar before the flow's code is asked for.
  const [inviteToken] = useState(() => (onInvite ? takeInviteToken() : null));
  // "Register your masjid" (D5e): no session involved — a proved address and a short form.
  const [onRegister] = useState(() => window.location.pathname === '/register');
  if (onRegister) return <LazyFlow load={loadRegister}>{(RegisterFlow) => <RegisterFlow />}</LazyFlow>;
  if (onInvite) {
    return (
      <LazyFlow load={loadInvite}>
        {(InviteFlow) => (
          <InviteFlow
            token={inviteToken}
            onDone={() => {
              // A fresh start of the app with the new session cookie (the router never saw a signed-in admin yet).
              window.location.replace('/');
            }}
          />
        )}
      </LazyFlow>
    );
  }
  return <SignedIn>{children}</SignedIn>;
}

function SignedIn({ children }: { readonly children: ReactNode }) {
  const errorText = useErrorText();
  const me = useMe();
  // Asked together with the session, not by the login screen: its optional buttons used to arrive after the first
  // paint and pushed everything up by a button's height (T9.3).
  const methods = useAuthMethods();
  if (isSignedOut(me.error)) {
    // Only the first answer is waited for: a later try must not take the screen away from someone who is using it.
    return methods.isFetched ? <LoginScreen methods={methods.data} /> : <FlowPending />;
  }
  if (me.data === undefined) {
    if (me.isPending) return <FlowPending />;
    return (
      <FlowFailed
        message={errorText(me.error)}
        onRetry={() => {
          void me.refetch();
        }}
      />
    );
  }
  // Signed in, also when the last check got no answer (bad network): the screen and what was typed on it stay.
  if (me.data.undertakingRequired) {
    return <LazyFlow load={loadUndertaking}>{(UndertakingScreen) => <UndertakingScreen />}</LazyFlow>;
  }
  // Another admin starts with fresh screens, never with what the one before had open or typed.
  return (
    <MeContext key={me.data.admin.id} value={me.data}>
      {children}
    </MeContext>
  );
}
