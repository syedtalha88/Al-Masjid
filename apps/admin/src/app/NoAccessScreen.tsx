import { useTranslation } from '@mc/i18n/react';
import { Button, EmptyState } from '@mc/ui/components';
import { Screen, useNavigator } from '@mc/ui/navigation';

/** A screen outside the admin's role, opened by its address (DECISIONS #253): says so, with the way home. */
export function NoAccessScreen() {
  const { t } = useTranslation('admin');
  const { t: tErrors } = useTranslation('errors');
  const navigator = useNavigator();
  return (
    <Screen title={t('noAccess.title')}>
      <EmptyState
        className="mt-12"
        title={tErrors('FORBIDDEN')}
        body={t('noAccess.body')}
        action={
          <Button
            size="lg"
            onPress={() => {
              navigator.back();
            }}
          >
            {t('noAccess.back')}
          </Button>
        }
      />
    </Screen>
  );
}
