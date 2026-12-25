// The masjid's QR code and follow code for its own admins (07 B3, DECISIONS #251): show it to somebody who scans it,
// share it, copy the link or save the picture. The printed poster stays with the Super Admin (C3).
import { useTranslation } from '@mc/i18n/react';
import { BRAND } from '@mc/shared/brand';
import { Button, EmptyState, Sheet, Skeleton, useToast } from '@mc/ui/components';
import { CopyIcon, DownloadIcon, ShareIcon } from '@mc/ui/icons';
import { QrCodeView, qrMatrix, qrPng } from '@mc/ui/qr';
import { useEffect, useMemo, useState } from 'react';

import { useProfile } from '../../profile/hooks/use-profile.ts';
import { displayCode, followUrl, shareMasjid, whatsappLink } from '../lib/masjid-link.ts';

const APP_ORIGIN = import.meta.env.VITE_PUBLIC_APP_ORIGIN;

export interface MasjidQrSheetProps {
  readonly masjidId: string;
  readonly open: boolean;
  readonly onClose: () => void;
}

export function MasjidQrSheet({ masjidId, open, onClose }: MasjidQrSheetProps) {
  const { t } = useTranslation('admin');
  const { t: tc } = useTranslation();
  const profile = useProfile(open ? masjidId : undefined);
  return (
    <Sheet open={open} onClose={onClose} title={t('qr.title')}>
      {profile.data ? (
        <QrTools name={profile.data.name} code={profile.data.followCode} />
      ) : profile.isError ? (
        <EmptyState
          title={tc('appError.title')}
          action={
            <Button size="lg" variant="outline" onPress={() => void profile.refetch()}>
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : (
        <Skeleton className="mx-auto mb-4 size-72 rounded-lg" />
      )}
    </Sheet>
  );
}

function QrTools({ name, code }: { readonly name: string; readonly code: string }) {
  const { t } = useTranslation('admin');
  const toast = useToast();
  const url = followUrl(APP_ORIGIN, code);
  const shown = displayCode(code);
  // The picture is drawn before the tap: the share sheet must open inside it.
  const [picture, setPicture] = useState<File | null>(null);
  const matrix = useMemo(() => qrMatrix(url, 'Q'), [url]);
  useEffect(() => {
    let active = true;
    void qrPng(matrix, { caption: [name, shown], scale: 20 }).then((png) => {
      if (active && png) setPicture(new File([png], `qr-${code}.png`, { type: 'image/png' }));
    });
    return () => {
      active = false;
    };
  }, [matrix, name, shown, code]);

  const text = t('qr.shareText', { name, app: BRAND.name, code: shown });
  const share = async () => {
    if ((await shareMasjid({ title: name, text, url, picture })) === 'unavailable') {
      window.open(whatsappLink(`${text}\n${url}`), '_blank', 'noopener,noreferrer');
    }
  };
  const save = () => {
    if (!picture) return;
    const href = URL.createObjectURL(picture);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = picture.name;
    anchor.click();
    setTimeout(() => {
      URL.revokeObjectURL(href);
    }, 1000);
  };

  return (
    <div className="flex flex-col gap-4 pb-4">
      <p className="type-callout text-text-secondary">{t('qr.lead')}</p>
      <QrCodeView value={url} label={t('qr.label', { name })} size={240} caption={name} className="self-center" />
      <p className="flex flex-col items-center">
        <span className="type-footnote text-text-secondary">{t('qr.code')}</span>
        <span dir="ltr" className="type-title1 tracking-widest text-text" data-follow-code>
          {shown}
        </span>
      </p>
      <Button size="lg" fullWidth leadingIcon={<ShareIcon />} onPress={() => void share()}>
        {t('qr.share')}
      </Button>
      <Button
        size="lg"
        variant="secondary"
        fullWidth
        leadingIcon={<CopyIcon />}
        onPress={() => {
          void navigator.clipboard
            .writeText(url)
            .then(() => {
              toast.show({ message: t('qr.copied'), tone: 'success' });
            })
            .catch(() => {
              toast.show({ message: url });
            });
        }}
      >
        {t('qr.copy')}
      </Button>
      <Button size="lg" variant="outline" fullWidth leadingIcon={<DownloadIcon />} disabled={!picture} onPress={save}>
        {t('qr.save')}
      </Button>
    </div>
  );
}
