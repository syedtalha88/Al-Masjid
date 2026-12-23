// "Stop showing this UPI ID" on the C2 masjid page (F82, DECISIONS #233): every UPI ID the masjid shows donors now — its
// own and each needy person's — and those switched off, with the reason. Stopping (a reason the masjid reads) and showing
// again both need a step-up. When the change is saved but the public cache could not be cleared, or nobody could be told,
// the section says so and offers to do it again (the same call: nothing changes twice, and nobody is told twice). An entry names the other
// places that show the same ID; IDs that stay off for a person who is gone or has another one can be allowed again (★).
import { useLocale, useTranslation } from '@mc/i18n/react';
import { ltrIsolate } from '@mc/i18n/template-args';
import type { MasjidUpi } from '@mc/shared/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  InfoNote,
  SectionHeader,
  Sheet,
  SkeletonText,
  Tag,
  TextField,
  useToast,
} from '@mc/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

/** One UPI ID of the masjid. */
interface UpiEntry {
  readonly kind: 'masjid' | 'person';
  readonly id: string;
  readonly name: string | null;
  readonly vpa: string;
  readonly payeeName: string;
  readonly stopped: { readonly at: string; readonly reason: string; readonly vpa?: string } | null;
  /** Other places that show donors the same ID now: switching this one off leaves them. */
  readonly alsoShown: MasjidUpi['people'][number]['alsoShown'];
}

/** What was asked: stop with this reason, or show again (`null`). */
interface UpiChange {
  readonly entry: UpiEntry;
  readonly stop: string | null;
}

/** What a saved change still lacks. */
type Missing = 'purgeFailed' | 'alertsFailed';

const entriesOf = (upi: MasjidUpi): UpiEntry[] => [
  ...(upi.payment ? [{ ...upi.payment, kind: 'masjid' as const, name: null }] : []),
  ...upi.people.map((person) => ({ ...person, kind: 'person' as const, name: person.displayName })),
];

/** Shortest reason the API takes (`reasonSchema`). */
const REASON_MIN = 3;

export function MasjidUpiSection({ masjidId }: { readonly masjidId: string }) {
  const { t } = useTranslation('super');
  const { t: tc } = useTranslation();
  const { format } = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const run = useStepUp();
  const [stopping, setStopping] = useState<UpiEntry | null>(null);
  const [restoring, setRestoring] = useState<UpiEntry | null>(null);
  const [reason, setReason] = useState('');
  const [allowing, setAllowing] = useState<MasjidUpi['blocked'][number] | null>(null);
  /** The last change, while its cache purge or its alerts are still missing. */
  const [unfinished, setUnfinished] = useState<(UpiChange & { readonly missing: readonly Missing[] }) | null>(null);
  const upi = useQuery({
    queryKey: ['super', 'masjid', masjidId, 'upi'],
    queryFn: ({ signal }) => superApi.masjidUpi(masjidId, signal),
  });

  const change = useMutation({
    mutationFn: (input: UpiChange) => run(() => superApi.switchUpi(input.entry, input.stop)),
    onSuccess: async (result, input) => {
      setStopping(null);
      setRestoring(null);
      setReason('');
      const missing: Missing[] = [
        ...(result.cdnPurgeQueued ? [] : (['purgeFailed'] as const)),
        ...(result.alertsQueued ? [] : (['alertsFailed'] as const)),
      ];
      const [first] = missing;
      setUnfinished(first ? { ...input, missing } : null);
      toast.show(
        first
          ? { message: t(`upi.${first}`), tone: 'error' }
          : { message: t(input.stop === null ? 'upi.restored' : 'upi.stopped'), tone: 'success' },
      );
      await queryClient.invalidateQueries({ queryKey: ['super'] });
    },
    onError: async (error) => {
      if (error instanceof StepUpCancelled) return;
      setRestoring(null);
      toast.show({ message: errorText(error), tone: 'error' });
      // Another change may have come first (newer details live, the ID edited): show what is true now.
      await queryClient.invalidateQueries({ queryKey: ['super', 'masjid', masjidId, 'upi'] });
    },
  });

  const allow = useMutation({
    mutationFn: (entry: MasjidUpi['blocked'][number]) => run(() => superApi.allowUpi(entry)),
    onSuccess: () => {
      toast.show({ message: t('upi.allowed'), tone: 'success' });
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
    },
    onSettled: async () => {
      setAllowing(null);
      await queryClient.invalidateQueries({ queryKey: ['super'] });
    },
  });

  const entries = upi.data ? entriesOf(upi.data) : [];
  return (
    <section className="flex flex-col gap-3" data-masjid-upi>
      <SectionHeader title={t('upi.title')} />
      {unfinished ? (
        <div className="flex flex-col gap-3">
          {unfinished.missing.map((what) => (
            <InfoNote key={what}>{t(`upi.${what}`)}</InfoNote>
          ))}
          <Button
            variant="outline"
            loading={change.isPending}
            onPress={() => {
              change.mutate({ entry: unfinished.entry, stop: unfinished.stop });
            }}
          >
            {t(unfinished.missing.includes('purgeFailed') ? 'upi.purgeAgain' : 'upi.tryAgain')}
          </Button>
        </div>
      ) : null}
      {upi.isError ? (
        <EmptyState
          title={errorText(upi.error)}
          action={
            <Button
              onPress={() => {
                void upi.refetch();
              }}
            >
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : !upi.data ? (
        <SkeletonText lines={3} />
      ) : entries.length === 0 ? (
        <InfoNote>{t('upi.none')}</InfoNote>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li
              key={`${entry.kind}-${entry.id}`}
              className="flex flex-col gap-3 rounded-md bg-surface p-4 shadow-e1"
              data-upi={entry.kind}
              data-upi-off={entry.stopped !== null}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="type-caption text-text-secondary" dir="auto">
                    {entry.name ?? t('upi.masjidOwn')}
                  </span>
                  <span className="type-headline break-all text-text" dir="ltr">
                    {entry.vpa}
                  </span>
                  <span className="type-callout text-text-secondary" dir="auto">
                    {entry.payeeName}
                  </span>
                </div>
                {entry.stopped ? <Tag tone="danger">{t('upi.off')}</Tag> : null}
              </div>
              {entry.stopped ? (
                <div className="flex flex-col gap-0.5 type-callout text-text-secondary">
                  <span dir="auto">
                    {t('upi.offReason', {
                      date: format.date(new Date(entry.stopped.at), 'medium'),
                      reason: entry.stopped.reason,
                    })}
                  </span>
                  {entry.stopped.vpa !== undefined && entry.stopped.vpa !== entry.vpa ? (
                    <span>{t('upi.was', { vpa: ltrIsolate(entry.stopped.vpa) })}</span>
                  ) : null}
                </div>
              ) : null}
              {entry.alsoShown.length > 0 ? (
                <div className="flex flex-col gap-0.5 type-callout text-text-secondary" data-upi-also>
                  <span>{t('upi.alsoShown')}</span>
                  <ul className="flex flex-col gap-0.5">
                    {entry.alsoShown.map((use, index) => (
                      <li key={`${use.masjidId}-${String(index)}`}>
                        <bdi>{use.masjidName}</bdi>
                        {' · '}
                        <bdi>{use.personName ?? t('upi.masjidOwn')}</bdi>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <Button
                variant={entry.stopped ? 'outline' : 'danger'}
                onPress={() => {
                  if (entry.stopped) setRestoring(entry);
                  else setStopping(entry);
                }}
              >
                {t(entry.stopped ? 'upi.restore' : 'upi.stop')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {upi.data && upi.data.blocked.length > 0 ? (
        <div className="flex flex-col gap-3" data-upi-blocked>
          <h3 className="type-headline text-text">{t('upi.blockedTitle')}</h3>
          <InfoNote>{t('upi.blockedNote')}</InfoNote>
          <ul className="flex flex-col gap-3">
            {upi.data.blocked.map((entry) => (
              <li
                key={`${entry.personId}-${entry.vpa}`}
                className="flex flex-col gap-3 rounded-md bg-surface p-4 shadow-e1"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="type-headline break-all text-text" dir="ltr">
                    {entry.vpa}
                  </span>
                  <span className="type-callout text-text-secondary">{format.date(new Date(entry.at), 'medium')}</span>
                </div>
                <Button
                  variant="outline"
                  onPress={() => {
                    setAllowing(entry);
                  }}
                >
                  {t('upi.allow')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Sheet
        open={stopping !== null}
        onClose={() => {
          setStopping(null);
          setReason('');
        }}
        title={t('upi.stop')}
        footer={
          <Button
            size="lg"
            fullWidth
            variant="danger"
            disabled={reason.trim().length < REASON_MIN}
            loading={change.isPending}
            onPress={() => {
              if (stopping) change.mutate({ entry: stopping, stop: reason.trim() });
            }}
          >
            {t('upi.stop')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3 pb-4">
          <InfoNote>
            {t(stopping?.kind === 'person' ? 'upi.stopBodyPerson' : 'upi.stopBody', {
              vpa: ltrIsolate(stopping?.vpa ?? ''),
            })}
          </InfoNote>
          <TextField
            label={t('upi.reason')}
            hint={t('upi.reasonHint')}
            value={reason}
            maxLength={300}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
      </Sheet>
      <Dialog
        open={restoring !== null}
        loading={change.isPending}
        onClose={() => {
          setRestoring(null);
        }}
        title={t('upi.restore')}
        body={t('upi.restoreBody', { vpa: ltrIsolate(restoring?.vpa ?? '') })}
        confirmLabel={t('upi.restore')}
        onConfirm={() => {
          if (restoring) change.mutate({ entry: restoring, stop: null });
        }}
      />
      <Dialog
        open={allowing !== null}
        loading={allow.isPending}
        onClose={() => {
          setAllowing(null);
        }}
        title={t('upi.allow')}
        body={t('upi.allowBody', { vpa: ltrIsolate(allowing?.vpa ?? '') })}
        confirmLabel={t('upi.allow')}
        onConfirm={() => {
          if (allowing) allow.mutate(allowing);
        }}
      />
    </section>
  );
}
