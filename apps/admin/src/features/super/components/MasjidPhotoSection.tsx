// C3 masjid photo (demo plan D4, DECISIONS #198): the Super Admin sets or replaces the photo — onboarding, or a masjid
// that sent its photo another way. Before the file picker, the same ownership question as the admin's own upload
// ("this masjid gave us this photo or may share it"); the server sanitizes it and refuses photos showing a QR code.
import { useTranslation } from '@mc/i18n/react';
import { Button, Dialog, SectionHeader, useToast } from '@mc/ui/components';
import { CameraIcon, MosqueIcon } from '@mc/ui/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useRef, useState } from 'react';

import { useErrorText } from '../../auth/hooks/use-session.ts';
import { superApi } from '../api/super-api.ts';

export interface MasjidPhotoSectionProps {
  readonly masjidId: string;
  readonly masjidName: string;
  readonly photoUrl: string | undefined;
}

export function MasjidPhotoSection({ masjidId, masjidName, photoUrl }: MasjidPhotoSectionProps) {
  const { t } = useTranslation('super');
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [asking, setAsking] = useState(false);
  const upload = useMutation({
    mutationFn: (file: File) => superApi.uploadMasjidPhoto(masjidId, file, file.name),
    onSuccess: async ({ cdnPurgeQueued }) => {
      // Not queued: the photo that was replaced can still be reached; replacing it again asks for all of them.
      toast.show(
        cdnPurgeQueued
          ? { message: t('photo.saved'), tone: 'success' }
          : { message: t('photo.oldStays'), tone: 'error' },
      );
      await queryClient.invalidateQueries({ queryKey: ['super'] });
    },
    onError: (error) => {
      toast.show({ message: errorText(error), tone: 'error' });
    },
  });
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) upload.mutate(file);
  };

  return (
    <section className="flex flex-col gap-3" data-masjid-photo>
      <SectionHeader title={t('photo.title')} />
      <div className="flex flex-col gap-4 rounded-md bg-surface p-4 shadow-e1 sm:flex-row sm:items-center">
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={t('photo.alt', { name: masjidName })}
            className="aspect-video w-full rounded-md object-cover sm:w-60"
            loading="lazy"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center rounded-md bg-surface-muted text-text-tertiary sm:w-60">
            <MosqueIcon size={48} />
          </div>
        )}
        <div className="flex flex-col gap-3">
          <p className="type-callout text-text-secondary">{photoUrl ? t('photo.replaceHint') : t('photo.none')}</p>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={choose}
          />
          <Button
            size="md"
            leadingIcon={<CameraIcon />}
            loading={upload.isPending}
            onPress={() => {
              setAsking(true);
            }}
          >
            {photoUrl ? t('photo.replace') : t('photo.upload')}
          </Button>
        </div>
      </div>
      <Dialog
        open={asking}
        onClose={() => {
          setAsking(false);
        }}
        title={t('photo.rightsTitle')}
        body={t('photo.rightsBody')}
        confirmLabel={t('photo.rightsYes')}
        onConfirm={() => {
          setAsking(false);
          // Still inside the tap on "Yes", so the browser opens the picker.
          input.current?.click();
        }}
      />
    </section>
  );
}
