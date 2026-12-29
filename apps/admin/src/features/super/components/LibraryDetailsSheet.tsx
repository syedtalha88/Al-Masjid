// C8 "Edit details" (demo plan D2, DECISIONS #196): the metadata a reviewer adds to a sourced entry — tags, the dua
// category a dua is suggested for, how many times a dhikr is said and when. The Arabic and the translations are never
// edited here: the sources' terms allow republishing only without modification. These fields keep the entry's status
// (DECISIONS #108), except `repeat` / `occasions`, which the data layer treats as content: back to draft, and ★
// (DECISIONS #266). They are sent only when they changed, so new tags alone need neither.
import { useTranslation } from '@mc/i18n/react';
import { libraryTagSchema, type SuperLibraryEntry, type SuperLibraryPatch } from '@mc/shared/contracts';
import { Button, Checkbox, Select, Sheet, TextField, useToast } from '@mc/ui/components';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { StepUpCancelled, useStepUp } from '../../auth/components/StepUpProvider.tsx';
import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

const CATEGORIES = ['illness', 'inteqal', 'other'] as const;
const OCCASIONS = ['after_salah', 'morning', 'evening'] as const;
type Category = (typeof CATEGORIES)[number] | 'none';

/** Tags typed with spaces or commas → valid slugs, no repeats. */
export function tagsOf(text: string): string[] {
  const tags = text
    .toLowerCase()
    .split(/[\s,]+/)
    .filter((tag) => libraryTagSchema.safeParse(tag).success);
  return [...new Set(tags)].slice(0, 20);
}

export interface LibraryDetailsSheetProps {
  readonly entry: SuperLibraryEntry;
  readonly open: boolean;
  readonly onClose: () => void;
}

export function LibraryDetailsSheet({ entry, open, onClose }: LibraryDetailsSheetProps) {
  const { t } = useTranslation('super');
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const run = useStepUp();
  const [tags, setTags] = useState(entry.tags.join(' '));
  const [category, setCategory] = useState<Category>(entry.duaCategory ?? 'none');
  const [repeat, setRepeat] = useState(entry.repeat === undefined ? '' : String(entry.repeat));
  const [occasions, setOccasions] = useState<readonly string[]>(entry.occasions ?? []);
  const repeatNumber = repeat.trim() === '' ? null : Number(repeat);
  const repeatValid =
    repeatNumber === null || (Number.isInteger(repeatNumber) && repeatNumber >= 1 && repeatNumber <= 1000);

  const save = useMutation({
    mutationFn: () => {
      const nextOccasions = OCCASIONS.filter((occasion) => occasions.includes(occasion));
      const occasionsChanged =
        nextOccasions.join() !== OCCASIONS.filter((occasion) => entry.occasions?.includes(occasion)).join();
      const patch: SuperLibraryPatch = {
        tags: tagsOf(tags),
        ...(entry.kind === 'dua' ? { dua_category: category === 'none' ? null : category } : {}),
        ...(entry.kind === 'dhikr'
          ? {
              ...(repeatNumber === (entry.repeat ?? null) ? {} : { repeat: repeatNumber }),
              ...(occasionsChanged ? { occasions: nextOccasions.length > 0 ? nextOccasions : null } : {}),
            }
          : {}),
      };
      return run(() => superApi.updateLibraryEntry(entry.id, patch));
    },
    onSuccess: async () => {
      onClose();
      toast.show({ message: t('library.detailsSaved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['super', 'library'] });
    },
    onError: (error) => {
      if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
    },
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('library.editDetails')}
      footer={
        <Button
          size="lg"
          fullWidth
          disabled={!repeatValid}
          loading={save.isPending}
          onPress={() => {
            save.mutate();
          }}
        >
          {t('library.saveDetails')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        <TextField
          label={t('library.tags')}
          hint={t('library.tagsHint')}
          value={tags}
          maxLength={600}
          onChange={(event) => {
            setTags(event.target.value);
          }}
        />
        {entry.kind === 'dua' ? (
          <Select<Category>
            label={t('library.category')}
            value={category}
            onChange={setCategory}
            options={[
              { value: 'none', label: t('library.noCategory') },
              ...CATEGORIES.map((value) => ({ value, label: t(`library.categories.${value}`) })),
            ]}
          />
        ) : null}
        {entry.kind === 'dhikr' ? (
          <>
            <TextField
              label={t('library.repeatLabel')}
              hint={t('library.repeatHint')}
              inputMode="numeric"
              value={repeat}
              maxLength={4}
              {...(repeatValid ? {} : { error: t('library.repeatInvalid') })}
              onChange={(event) => {
                setRepeat(event.target.value.replace(/\D/g, ''));
              }}
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="type-subhead text-text">{t('library.occasionsLabel')}</legend>
              {OCCASIONS.map((occasion) => (
                <Checkbox
                  key={occasion}
                  checked={occasions.includes(occasion)}
                  label={t(`library.occasions.${occasion}`)}
                  onChange={(checked) => {
                    setOccasions((current) =>
                      checked ? [...current, occasion] : current.filter((value) => value !== occasion),
                    );
                  }}
                />
              ))}
            </fieldset>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}
