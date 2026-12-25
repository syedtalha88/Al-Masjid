import { useTranslation } from '@mc/i18n/react';
import type { SuperAdminRow } from '@mc/shared/contracts';
import { Button, InfoNote, Select, useToast } from '@mc/ui/components';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

/**
 * The role in the person's sheet (C2, F119): choosing another one shows what it allows and the button that saves it (★).
 * A refusal (the masjid would lose its last owner) stays below it: a toast would lie under the sheet.
 */
export function AdminRoleField({
  admin,
  masjidId,
  onSaved,
  onRefused,
}: {
  readonly admin: SuperAdminRow;
  readonly masjidId: string;
  readonly onSaved: () => void;
  /** The list below may be old: somebody else changed it meanwhile. */
  readonly onRefused: () => void;
}) {
  const { t } = useTranslation('super');
  const toast = useToast();
  const errorText = useErrorText();
  const run = useStepUp();
  const [role, setRole] = useState(admin.role);
  const save = useMutation({
    mutationFn: () => run(() => superApi.changeRole(admin.id, masjidId, role)),
    onSuccess: () => {
      toast.show({ message: t('admin.roleChanged'), tone: 'success' });
      onSaved();
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) onRefused();
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <Select<SuperAdminRow['role']>
        label={t('admin.role')}
        value={role}
        onChange={(value) => {
          save.reset();
          setRole(value);
        }}
        options={(['owner', 'editor', 'member'] as const).map((value) => ({ value, label: t(`admin.roles.${value}`) }))}
      />
      {role === admin.role ? null : (
        <>
          <InfoNote>
            {t(`admin.roleHints.${role}`)}
            {admin.role === 'owner' ? ` ${t('admin.roleFromOwner')}` : null}
          </InfoNote>
          {save.error && !(save.error instanceof StepUpCancelled) ? (
            <p role="alert" className="type-footnote text-danger">
              {errorText(save.error)}
            </p>
          ) : null}
          <Button
            fullWidth
            loading={save.isPending}
            onPress={() => {
              save.mutate();
            }}
          >
            {t('admin.saveRole')}
          </Button>
        </>
      )}
    </div>
  );
}
