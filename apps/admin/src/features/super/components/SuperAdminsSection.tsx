import { useLocale, useTranslation } from '@mc/i18n/react';
import type { SuperAdminAccounts } from '@mc/shared/contracts';
import { Button, Dialog, InfoNote, ListRow, Sheet, SkeletonText, useToast } from '@mc/ui/components';
import { ShieldCheckIcon, UserCircleIcon } from '@mc/ui/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

type Account = SuperAdminAccounts['superAdmins'][number];
const SUPER_ADMINS_KEY = ['super', 'super-admins'] as const;

/**
 * C10 "Super Admins" (F81): who has full access, and ★ "Lock out" for another one whose login is lost or stolen — confirm, then
 * the screen lock. Never offered for oneself; there is no undo in the app.
 */
export function SuperAdminsSection() {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const run = useStepUp();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Account | null>(null);
  const accounts = useQuery({
    queryKey: SUPER_ADMINS_KEY,
    queryFn: ({ signal }) => superApi.superAdmins(signal),
    enabled: open,
  });
  const lock = useMutation({
    mutationFn: (account: Account) => run(() => superApi.lockSuperAdmin(account.id)),
    onSuccess: async (_, account) => {
      setTarget(null);
      toast.show({ message: t('supers.locked', { name: account.displayName }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: SUPER_ADMINS_KEY });
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
    },
  });
  // Oneself first, locked accounts last.
  const place = (account: Account) => (account.you ? 0 : account.status === 'disabled' ? 2 : 1);
  const rows = [...(accounts.data?.superAdmins ?? [])].sort((a, b) => place(a) - place(b));
  const name = target?.displayName ?? '';
  return (
    <>
      <div className="rounded-md bg-surface shadow-e1">
        <ListRow
          className="px-4"
          leading={<ShieldCheckIcon />}
          title={t('supers.title')}
          subtitle={t('supers.row')}
          onPress={() => {
            setOpen(true);
          }}
        />
      </div>
      <Sheet
        open={open && target === null}
        onClose={() => {
          setOpen(false);
        }}
        title={t('supers.title')}
      >
        <div className="flex flex-col gap-4 pb-4">
          <p className="type-body text-text-secondary">{t('supers.lead')}</p>
          {accounts.data ? (
            <ul className="flex flex-col divide-y divide-border">
              {rows.map((account) => (
                <li key={account.id}>
                  <ListRow
                    leading={<UserCircleIcon />}
                    title={<bdi>{account.displayName}</bdi>}
                    subtitle={
                      account.you
                        ? `${t('supers.you')} · ${t(`supers.statuses.${account.status}`)}`
                        : t(`supers.statuses.${account.status}`)
                    }
                    meta={
                      account.lastLoginAt
                        ? t('supers.lastLogin', { date: format.date(new Date(account.lastLoginAt), 'medium') })
                        : t('supers.neverLogin')
                    }
                    {...(account.you || account.status === 'disabled'
                      ? {}
                      : {
                          trailing: (
                            <Button
                              variant="outline"
                              aria-label={t('supers.lockLabel', { name: account.displayName })}
                              onPress={() => {
                                setTarget(account);
                              }}
                            >
                              {t('supers.lock')}
                            </Button>
                          ),
                        })}
                  />
                </li>
              ))}
            </ul>
          ) : accounts.error ? (
            <InfoNote>{errorText(accounts.error)}</InfoNote>
          ) : (
            <SkeletonText lines={3} />
          )}
          {accounts.data && rows.every((account) => account.you || account.status === 'disabled') ? (
            <InfoNote>{t('supers.onlyYou')}</InfoNote>
          ) : null}
        </div>
      </Sheet>
      <Dialog
        open={target !== null}
        onClose={() => {
          setTarget(null);
        }}
        title={t('supers.confirmTitle', { name })}
        body={t('supers.confirmBody')}
        confirmLabel={t('supers.lock')}
        destructive
        loading={lock.isPending}
        onConfirm={() => {
          if (target) lock.mutate(target);
        }}
      />
    </>
  );
}
