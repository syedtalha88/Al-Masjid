// C8 import batches (demo plan D2, DECISIONS #196): each imported file with its review progress, the review pack for the
// owner's scholar (CSV download, printable page) and ★ "Verify batch" with the reviewer's name. Verification stays a
// human decision — nothing here verifies on its own.
import { wallClockInZone } from '@mc/domain/time';
import { Time, useLocale, useTranslation } from '@mc/i18n/react';
import { Button, InfoNote, ProgressBar, Sheet, TextField, useToast } from '@mc/ui/components';
import { DownloadIcon } from '@mc/ui/icons';
import { useNavigator } from '@mc/ui/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

/** Downloads a Blob under `name` (the browser's own save flow). */
function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export interface LibraryBatchesProps {
  /** Show only this batch's entries in the list below (or all again with `undefined`). */
  readonly onShow: (batchId: string | undefined) => void;
  readonly shown: string | undefined;
}

export function LibraryBatches({ onShow, shown }: LibraryBatchesProps) {
  const { t } = useTranslation('super');
  const { format } = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const navigator = useNavigator();
  const run = useStepUp();
  const client = useQueryClient();
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verifier, setVerifier] = useState('');
  const batches = useQuery({
    queryKey: ['super', 'library', 'batches'],
    queryFn: ({ signal }) => superApi.libraryBatches(signal),
  });
  const download = useMutation({
    mutationFn: (batchId: string) => superApi.libraryCsv({ batch: batchId }),
    onSuccess: (blob, batchId) => {
      save(blob, `library-review-${batchId.slice(0, 8)}.csv`);
    },
    onError: (error) => {
      toast.show({ message: errorText(error), tone: 'error' });
    },
  });
  const verify = useMutation({
    mutationFn: (batchId: string) => run(() => superApi.verifyLibraryBatch(batchId, verifier.trim())),
    onSuccess: async (result) => {
      setVerifying(null);
      toast.show({ message: t('library.batchVerified', { count: result.verified }), tone: 'success' });
      await client.invalidateQueries({ queryKey: ['super', 'library'] });
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
    },
  });

  const rows = batches.data?.batches ?? [];
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="library-batches" className="flex flex-col gap-3">
      <h2 id="library-batches" className="type-headline text-text">
        {t('library.batches')}
      </h2>
      <ul className="flex flex-col gap-3">
        {rows.map((batch) => {
          const reviewed = batch.entries === 0 ? 1 : (batch.verified + batch.retired) / batch.entries;
          return (
            <li key={batch.batchId} className="flex flex-col gap-3 rounded-md bg-surface p-4 shadow-e1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="type-callout text-text">
                  {format.date(new Date(batch.importedAt), 'medium')}{' '}
                  <Time value={wallClockInZone(new Date(batch.importedAt))} />
                </p>
                <p className="type-footnote text-text-secondary">
                  {t('library.batchCounts', {
                    entries: batch.entries,
                    draft: batch.draft,
                    verified: batch.verified,
                  })}
                </p>
              </div>
              <ProgressBar value={reviewed} label={t('library.batchProgress')} />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="md"
                  variant="outline"
                  leadingIcon={<DownloadIcon />}
                  loading={download.isPending && download.variables === batch.batchId}
                  onPress={() => {
                    download.mutate(batch.batchId);
                  }}
                >
                  {t('library.reviewCsv')}
                </Button>
                <Button
                  size="md"
                  variant="outline"
                  onPress={() => {
                    navigator.push(`/super/library/review?batch=${encodeURIComponent(batch.batchId)}`);
                  }}
                >
                  {t('library.reviewPrint')}
                </Button>
                <Button
                  size="md"
                  variant={shown === batch.batchId ? 'secondary' : 'outline'}
                  aria-pressed={shown === batch.batchId}
                  onPress={() => {
                    onShow(shown === batch.batchId ? undefined : batch.batchId);
                  }}
                >
                  {t('library.showBatch')}
                </Button>
                {batch.draft > 0 ? (
                  <Button
                    size="md"
                    onPress={() => {
                      setVerifier('');
                      setVerifying(batch.batchId);
                    }}
                  >
                    {t('library.verifyBatch', { count: batch.draft })}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <Sheet
        open={verifying !== null}
        onClose={() => {
          setVerifying(null);
        }}
        title={t('library.verifyBatchTitle')}
        footer={
          <Button
            size="lg"
            fullWidth
            disabled={verifier.trim().length < 2}
            loading={verify.isPending}
            onPress={() => {
              if (verifying) verify.mutate(verifying);
            }}
          >
            {t('library.verify')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3 pb-4">
          <InfoNote>{t('library.verifyBatchHint')}</InfoNote>
          <TextField
            label={t('library.verifier')}
            value={verifier}
            maxLength={120}
            autoComplete="name"
            onChange={(event) => {
              setVerifier(event.target.value);
            }}
          />
        </div>
      </Sheet>
    </section>
  );
}
