import { useLocale, useTranslation } from '@mc/i18n/react';
import { BRAND } from '@mc/shared/brand';
import type { InviteLink } from '@mc/shared/contracts';
import {
  Button,
  Dialog,
  IconButton,
  InfoNote,
  ListRow,
  SectionHeader,
  Sheet,
  SkeletonText,
  Switch,
  TextField,
  useToast,
} from '@mc/ui/components';
import {
  CopyIcon,
  DeviceMobileIcon,
  FingerprintIcon,
  PencilIcon,
  PlusIcon,
  ShareIcon,
  SignOutIcon,
  TrashIcon,
  UserCircleIcon,
} from '@mc/ui/icons';
import { Screen, useNavigator } from '@mc/ui/navigation';
import { PermissionSteps } from '@mc/ui/permission';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { stopAlertsOnSignOut, useAlerts } from '../features/alerts/use-alerts.ts';
import { authApi, SIGN_IN_METHODS_KEY } from '../features/auth/api/auth-api.ts';
import { LanguagePicker } from '../features/auth/components/LanguagePicker.tsx';
import { SignInEmailSection } from '../features/auth/components/SignInEmailSection.tsx';
import { StepUpCancelled, StepUpProvider, useStepUp } from '../features/auth/components/StepUpProvider.tsx';
import { endSession, useErrorText, useSignedInAdmin } from '../features/auth/hooks/use-session.ts';
import WhatsNewSheet from '../features/whats-new/components/WhatsNewSheet.tsx';

export const Route = createFileRoute('/account')({
  component: Account,
});

const SESSIONS_KEY = ['auth', 'sessions'] as const;
const PASSKEYS_KEY = ['auth', 'passkeys'] as const;
/** What the removal did to the e-mail login (the server's answer). */
const PASSKEY_REMOVED = {
  none: 'account.passkeyRemoved',
  removed: 'account.passkeyRemovedEmailOff',
  kept: 'account.passkeyRemovedEmailStays',
} as const;

/**
 * What the removal will do to the other ways in, said before it happens. The login of this phone logs it out: then its
 * owner has to get in with what is left, and only they know whether that still works (AN3). A synced login can be on a lost
 * phone as well: then the e-mail login stays only if they leave it on (AP2).
 */
function noteFor(login: {
  readonly current: boolean;
  readonly email: boolean;
  readonly last: boolean;
  readonly synced: boolean;
}) {
  if (login.email && login.last) return 'account.passkeyEmailStays';
  if (login.current && login.email && login.synced) return 'account.passkeyShared';
  if (login.current) return login.email ? 'account.passkeyThisPhoneEmail' : 'account.passkeyThisPhone';
  return login.email ? 'account.passkeyEmailEnds' : null;
}

/**
 * B13 "My account": language, logins (passkeys: rename, remove — F81 —, add another phone; e-mail login — DECISIONS #199), logged-in devices (log out one), log out,
 * log out everywhere, and the accepted undertaking version.
 */
/** Adding a passkey needs the screen lock again (security review H1), so the screen has the step-up dialog. */
function Account() {
  return (
    <StepUpProvider>
      <AccountContent />
    </StepUpProvider>
  );
}

function AccountContent() {
  const { t } = useTranslation('admin');
  const runWithStepUp = useStepUp();
  const { format } = useLocale();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const me = useSignedInAdmin();
  const sessions = useQuery({ queryKey: SESSIONS_KEY, queryFn: ({ signal }) => authApi.sessions(signal) });
  const passkeys = useQuery({ queryKey: PASSKEYS_KEY, queryFn: ({ signal }) => authApi.passkeys(signal) });
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const [removing, setRemoving] = useState<{
    id: string;
    label: string;
    current: boolean;
    synced: boolean;
    emailToo: boolean;
  } | null>(null);
  const [link, setLink] = useState<InviteLink | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [notes, setNotes] = useState(false);
  const now = new Date();

  const onError = (error: unknown) => {
    toast.show({ message: errorText(error), tone: 'error' });
  };
  const signedOut = () => endSession(queryClient);
  const revoke = useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
    onError,
  });
  const rename = useMutation({
    mutationFn: (input: { id: string; label: string }) => authApi.renamePasskey(input.id, input.label),
    onSuccess: async () => {
      setRenaming(null);
      await queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
    onError,
  });
  // F81: a masjid admin's e-mail login counts as another way in; the server decides, this only explains it up front.
  const methods = useQuery({
    queryKey: SIGN_IN_METHODS_KEY,
    queryFn: ({ signal }) => authApi.signInMethods(signal),
    enabled: me.admin.role === 'masjid_admin',
  });
  const lastPasskey = passkeys.data?.passkeys.length === 1;
  const onlyWayIn = lastPasskey && !methods.data?.email;
  const removalNote = noteFor({
    current: removing?.current === true,
    email: Boolean(methods.data?.email),
    last: lastPasskey,
    synced: removing?.synced === true,
  });
  const remove = useMutation({
    mutationFn: (login: { id: string; emailToo: boolean }) =>
      runWithStepUp(() => authApi.removePasskey(login.id, login.emailToo)),
    onSuccess: async ({ signedOut: here, emailLogin }) => {
      setRemoving(null);
      toast.show({ message: t(PASSKEY_REMOVED[emailLogin]), tone: 'success' });
      if (here) {
        await signedOut();
        return;
      }
      await Promise.all(
        [PASSKEYS_KEY, SESSIONS_KEY, SIGN_IN_METHODS_KEY].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) onError(error);
    },
  });
  const addDevice = useMutation({
    mutationFn: () => runWithStepUp(authApi.addDeviceLink),
    onSuccess: setLink,
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) onError(error);
    },
  });
  // Alerts stop on this phone first (the session that may remove the subscription is about to end — T4.6).
  const logout = useMutation({
    mutationFn: async () => {
      await stopAlertsOnSignOut();
      await authApi.logout();
    },
    onSuccess: signedOut,
    onError,
  });
  const logoutAll = useMutation({
    mutationFn: async () => {
      await stopAlertsOnSignOut();
      await authApi.logoutAll();
    },
    onSuccess: signedOut,
    onError,
  });

  const nav = useNavigator();
  return (
    <Screen title={t('account.title')}>
      <div className="flex flex-col gap-8 pb-10">
        <section className="flex flex-col gap-3">
          <SectionHeader title={t('account.language')} />
          <LanguagePicker name="account-language" hideLegend />
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title={t('account.passkeys')} />
          <p className="type-footnote text-text-secondary">{t('account.passkeysLead')}</p>
          {passkeys.data ? (
            <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
              {passkeys.data.passkeys.map((p) => (
                <li key={p.id}>
                  <ListRow
                    className="px-4"
                    leading={<FingerprintIcon />}
                    title={p.label}
                    subtitle={t('account.passkeyAdded', { date: format.date(new Date(p.createdAt), 'medium') })}
                    trailing={
                      <>
                        <IconButton
                          label={`${t('account.rename')}: ${p.label}`}
                          icon={<PencilIcon />}
                          onPress={() => {
                            setRenaming({ id: p.id, label: p.label });
                          }}
                        />
                        <IconButton
                          label={`${t('account.passkeyRemove')}: ${p.label}`}
                          icon={<TrashIcon className="text-danger" />}
                          onPress={() => {
                            if (onlyWayIn) toast.show({ message: t('account.passkeyOnly') });
                            else
                              setRemoving({
                                id: p.id,
                                label: p.label,
                                current: p.current === true,
                                synced: p.backedUp || p.deviceType === 'multiDevice',
                                emailToo: false,
                              });
                          }}
                        />
                      </>
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <SkeletonText lines={2} />
          )}
          <Button
            variant="outline"
            fullWidth
            leadingIcon={<PlusIcon />}
            loading={addDevice.isPending}
            onPress={() => {
              addDevice.mutate();
            }}
          >
            {t('account.addDevice')}
          </Button>
        </section>

        {/* The Super Admin logs in with a passkey only (DECISIONS #199). */}
        {me.admin.role === 'masjid_admin' ? <SignInEmailSection /> : null}

        <AlertsSection />

        <section className="flex flex-col gap-3">
          <SectionHeader title={t('account.sessions')} />
          {sessions.data ? (
            <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
              {sessions.data.sessions.map((s) => (
                <li key={s.id}>
                  <ListRow
                    className="px-4"
                    leading={<DeviceMobileIcon />}
                    title={s.device ?? t('account.unknownDevice')}
                    subtitle={
                      s.current
                        ? t('account.thisDevice')
                        : t('account.lastUsed', { time: format.relative(new Date(s.lastSeenAt), now) })
                    }
                    {...(s.current
                      ? {}
                      : {
                          trailing: (
                            <Button
                              variant="ghost"
                              size="md"
                              loading={revoke.isPending && revoke.variables === s.id}
                              onPress={() => {
                                revoke.mutate(s.id);
                              }}
                            >
                              {t('account.signOut')}
                            </Button>
                          ),
                        })}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <SkeletonText lines={2} />
          )}
        </section>

        {me.undertakingVersion ? (
          <section className="flex flex-col gap-3">
            <SectionHeader title={t('account.undertaking')} />
            <InfoNote>{t('undertaking.accepted', { version: me.undertakingVersion })}</InfoNote>
          </section>
        ) : null}

        <section className="rounded-md bg-surface shadow-e1">
          <ListRow
            className="px-4"
            leading={<UserCircleIcon />}
            title={t('myData.title')}
            subtitle={t('myData.row')}
            onPress={() => {
              nav.push('/account/data');
            }}
          />
        </section>

        <section className="rounded-md bg-surface shadow-e1">
          <ListRow
            className="px-4"
            title={t('whatsNew.title')}
            chevron
            onPress={() => {
              setNotes(true);
            }}
          />
        </section>

        {/* 05 §10 (T8.6): the legal texts and licenses. */}
        <section className="flex flex-col gap-3" data-legal-links>
          <SectionHeader title={t('legal.title')} />
          <ul className="flex flex-col divide-y divide-border rounded-md bg-surface shadow-e1">
            {(
              [
                ['undertaking', 'legal.undertaking'],
                ['content-policy', 'legal.contentPolicy'],
                ['terms', 'legal.terms'],
                ['privacy', 'legal.privacy'],
                ['licenses', 'legal.licenses'],
              ] as const
            ).map(([doc, key]) => (
              <li key={doc}>
                <ListRow
                  className="px-4"
                  title={t(key)}
                  chevron
                  onPress={() => {
                    nav.push(`/legal/${doc}`);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3">
          <Button
            variant="outline"
            fullWidth
            leadingIcon={<SignOutIcon className="rtl:-scale-x-100" />}
            loading={logout.isPending}
            onPress={() => {
              logout.mutate();
            }}
          >
            {t('account.signOut')}
          </Button>
          <Button
            variant="danger"
            fullWidth
            onPress={() => {
              setConfirmAll(true);
            }}
          >
            {t('account.signOutAll')}
          </Button>
        </section>
      </div>

      <Sheet
        open={renaming !== null}
        onClose={() => {
          setRenaming(null);
        }}
        title={t('account.rename')}
        footer={
          <Button
            size="lg"
            fullWidth
            loading={rename.isPending}
            disabled={!renaming?.label.trim()}
            onPress={() => {
              if (renaming) rename.mutate({ id: renaming.id, label: renaming.label.trim() });
            }}
          >
            {t('account.save')}
          </Button>
        }
      >
        <TextField
          label={t('account.renameLabel')}
          value={renaming?.label ?? ''}
          maxLength={60}
          onChange={(event) => {
            setRenaming((current) => (current ? { ...current, label: event.target.value } : current));
          }}
        />
      </Sheet>

      <Sheet
        open={link !== null}
        onClose={() => {
          setLink(null);
        }}
        title={t('account.addDevice')}
      >
        <div className="flex flex-col gap-4 pb-4">
          <p className="type-body text-text-secondary">{t('account.addDeviceLead')}</p>
          <Button
            variant="secondary"
            fullWidth
            leadingIcon={<CopyIcon />}
            onPress={() => {
              if (!link) return;
              void navigator.clipboard.writeText(link.inviteUrl).then(() => {
                toast.show({ message: t('account.linkCopied'), tone: 'success' });
              }, onError);
            }}
          >
            {t('account.copyLink')}
          </Button>
          {link ? (
            <a
              className="inline-flex min-h-14 items-center justify-center gap-2 rounded-full border-[1.5px] border-primary-700 px-5 type-subhead-strong text-primary-700"
              href={`https://wa.me/?text=${encodeURIComponent(t('account.whatsAppMessage', { url: link.inviteUrl }))}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ShareIcon />
              {t('account.shareWhatsApp')}
            </a>
          ) : null}
        </div>
      </Sheet>

      <WhatsNewSheet
        open={notes}
        onClose={() => {
          setNotes(false);
        }}
      />

      <Dialog
        open={removing !== null}
        onClose={() => {
          setRemoving(null);
        }}
        title={t('account.passkeyRemoveTitle', { label: removing?.label ?? '' })}
        body={
          <div className="flex flex-col gap-2">
            <span>{t('account.passkeyRemoveBody')}</span>
            {removalNote ? (
              <span className="break-words">{t(removalNote, { email: methods.data?.email ?? '' })}</span>
            ) : null}
            {removing && removalNote === 'account.passkeyShared' ? (
              <Switch
                checked={removing.emailToo}
                label={t('account.passkeyEmailToo')}
                description={t('account.passkeyEmailTooHint')}
                onChange={(emailToo) => {
                  setRemoving({ ...removing, emailToo });
                }}
              />
            ) : null}
          </div>
        }
        confirmLabel={t('account.passkeyRemove')}
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing);
        }}
      />

      <Dialog
        open={confirmAll}
        onClose={() => {
          setConfirmAll(false);
        }}
        title={t('account.signOutAllConfirmTitle')}
        body={t('account.signOutAllConfirmBody')}
        confirmLabel={t('account.signOutAll')}
        destructive
        loading={logoutAll.isPending}
        onConfirm={() => {
          logoutAll.mutate();
        }}
      />
    </Screen>
  );
}

/** "Alerts on this phone" (T4.6): security and job alerts for this admin, on the phones they choose. */
function AlertsSection() {
  const { t } = useTranslation('admin');
  const alerts = useAlerts();
  const note =
    alerts.status === 'install-first'
      ? t('push.alertsInstallFirst')
      : alerts.status === 'unsupported'
        ? t('push.alertsUnsupported')
        : undefined;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t('push.alerts')} />
      <div className="rounded-md bg-surface px-4 py-1 shadow-e1">
        <Switch
          checked={alerts.status === 'on'}
          label={t('push.alerts')}
          description={alerts.status === 'on' ? t('push.alertsOn') : t('push.alertsHint')}
          disabled={alerts.busy || note !== undefined}
          onChange={(on) => {
            void (on ? alerts.enable() : alerts.disable());
          }}
        />
      </div>
      {note ? <InfoNote>{note}</InfoNote> : null}
      {alerts.status === 'blocked' || (alerts.refused && alerts.status === 'off') ? (
        <PermissionSteps
          what="notifications"
          app={BRAND.adminShortName}
          busy={alerts.busy}
          onRetry={() => void alerts.enable()}
        />
      ) : null}
      {alerts.failed ? (
        <p role="alert" className="type-footnote text-danger">
          {t('push.alertsFailed')}
        </p>
      ) : null}
    </section>
  );
}
