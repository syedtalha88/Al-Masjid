import { useTranslation } from '@mc/i18n/react';
import type { AdminRuqyahEntry, RemoveItemRequest } from '@mc/shared/contracts';
import { Button, EmptyState, SectionHeader, SkeletonText, useToast } from '@mc/ui/components';
import { IlmContactCard, RuqyahCard } from '@mc/ui/content';
import { CheckCircleIcon } from '@mc/ui/icons';
import { useScreen } from '@mc/ui/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';

import { StepUpCancelled, useStepUp } from '../features/auth/components/StepUpProvider.tsx';
import { useErrorText } from '../features/auth/hooks/use-session.ts';
import { type SectionKind, superApi } from '../features/super/api/super-api.ts';
import { RemovalDialog } from '../features/super/components/RemovalDialog.tsx';
import { SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/masjids/$id/sections')({
  component: SectionsScreen,
});

interface Target {
  readonly kind: SectionKind;
  readonly id: string;
}

const MEDIA_ORIGIN: unknown = import.meta.env['VITE_PUBLIC_MEDIA_ORIGIN'];
/** The recording's address on the media origin (its key is a fixed pattern of ids: `AUDIO_KEY`). */
const recordingUrl = (entry: AdminRuqyahEntry) =>
  entry.audio && typeof MEDIA_ORIGIN === 'string' && MEDIA_ORIGIN !== ''
    ? `${MEDIA_ORIGIN.replace(/\/$/, '')}/a/m4a/${entry.audio.key}`
    : null;

/**
 * C2 "Ruqyah and contacts" (F83, DECISIONS #270): what the masjid's followers see besides posts, as they see it, each with
 * ★ Remove: a category for the masjid and a private note. Final: there is no restore.
 */
function SectionsScreen() {
  const { t } = useTranslation('super');
  return (
    <SuperFrame title={t('sections.title')} section="masjids">
      <Sections />
    </SuperFrame>
  );
}

/** The list and its ★ actions, inside SuperFrame, whose StepUpProvider `useStepUp` needs. */
function Sections() {
  const { t } = useTranslation('super');
  const { t: tc } = useTranslation();
  const { t: ta } = useTranslation('admin');
  const { params } = useScreen();
  const masjidId = params['id'] ?? '';
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const run = useStepUp();
  const [target, setTarget] = useState<Target | null>(null);
  const [opened, setOpened] = useState(0);
  const [purgeLost, setPurgeLost] = useState<(Target & { readonly removal: RemoveItemRequest }) | null>(null);
  const masjid = useQuery({
    queryKey: ['super', 'masjid', masjidId],
    queryFn: ({ signal }) => superApi.masjid(masjidId, signal),
  });
  const list = useQuery({
    queryKey: ['super', 'sections', masjidId],
    queryFn: ({ signal }) => superApi.sections(masjidId, signal),
  });
  const remove = useMutation({
    mutationFn: ({ kind, id, removal }: Target & { readonly removal: RemoveItemRequest }) =>
      run(() => superApi.removeSection(kind, id, removal)),
    onSuccess: async (result, removed) => {
      setTarget(null);
      setPurgeLost(result.cdnPurgeQueued ? null : removed);
      toast.show({
        message: result.cdnPurgeQueued ? t('reports.removed') : t('reports.purgeFailed'),
        tone: result.cdnPurgeQueued ? 'success' : 'error',
      });
      await queryClient.invalidateQueries({ queryKey: ['super'] });
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
    },
  });
  const row = (kind: SectionKind, id: string, card: ReactNode) => (
    <li key={id} className="flex flex-col gap-2" data-section-row={id}>
      {card}
      <Button
        variant="danger"
        size="lg"
        onPress={() => {
          setOpened((count) => count + 1);
          setTarget({ kind, id });
        }}
      >
        {`${t('reports.remove')} ★`}
      </Button>
    </li>
  );
  const error = list.error ?? masjid.error;
  return (
    <>
      {purgeLost ? (
        <Button
          className="mb-4"
          variant="secondary"
          size="lg"
          loading={remove.isPending}
          onPress={() => {
            remove.mutate(purgeLost);
          }}
        >
          {t('reports.clearCache')}
        </Button>
      ) : null}
      {error ? (
        <EmptyState
          className="mt-8"
          title={errorText(error)}
          action={
            <Button
              size="lg"
              onPress={() => {
                void list.refetch();
                void masjid.refetch();
              }}
            >
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : !list.data || !masjid.data ? (
        <SkeletonText lines={10} />
      ) : list.data.ruqyah.length + list.data.contacts.length === 0 ? (
        <EmptyState className="mt-8" illustration={<CheckCircleIcon size={48} />} title={t('sections.empty')} />
      ) : (
        <div className="flex max-w-xl flex-col gap-8">
          {list.data.ruqyah.length > 0 ? (
            <section className="flex flex-col gap-3">
              <SectionHeader title={ta('ruqyah.title')} />
              <ul className="flex flex-col gap-6">
                {list.data.ruqyah.map((entry) =>
                  row(
                    'ruqyah',
                    entry.id,
                    <RuqyahCard entry={entry} masjid={masjid.data.masjid.name} audioSrc={recordingUrl(entry)} />,
                  ),
                )}
              </ul>
            </section>
          ) : null}
          {list.data.contacts.length > 0 ? (
            <section className="flex flex-col gap-3">
              <SectionHeader title={ta('contacts.title')} />
              <ul className="flex flex-col gap-6">
                {list.data.contacts.map((contact) =>
                  row('contact', contact.id, <IlmContactCard contact={contact} preview />),
                )}
              </ul>
            </section>
          ) : null}
        </div>
      )}
      <RemovalDialog
        key={opened}
        open={target !== null}
        loading={remove.isPending}
        title={t('sections.removeTitle')}
        body={t('sections.removeBody')}
        onClose={() => {
          setTarget(null);
        }}
        onRemove={(removal) => {
          if (target) remove.mutate({ ...target, removal });
        }}
      />
    </>
  );
}
