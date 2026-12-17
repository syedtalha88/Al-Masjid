import { useLocale, useTranslation } from '@mc/i18n/react';
import {
  Button,
  EmptyState,
  InfoNote,
  SectionHeader,
  Sheet,
  SkeletonText,
  Tag,
  TextArea,
  useToast,
} from '@mc/ui/components';
import { MasjidTile } from '@mc/ui/icons';
import { useNavigator } from '@mc/ui/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';

import { StepUpCancelled, useStepUp } from '../features/auth/components/StepUpProvider.tsx';
import { useErrorText } from '../features/auth/hooks/use-session.ts';
import { superApi } from '../features/super/api/super-api.ts';
import { MasjidForm, type MasjidFormResult } from '../features/super/components/MasjidForm.tsx';
import { SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/registrations/$id')({
  component: Registration,
});

const STATUS_KEY = { open: 'statusOpen', approved: 'statusApproved', rejected: 'statusRejected' } as const;
const LANGUAGE = { en: 'English', hi: 'हिन्दी', ur: 'اردو', te: 'తెలుగు' } as const;

/** One labelled value of the request. */
function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="type-footnote text-text-secondary">{label}</dt>
      <dd className="type-body text-text">{children}</dd>
    </div>
  );
}

/**
 * C2b Registration (demo plan D5e, DECISIONS #201): what the applicant sent; ★ "Show phone" to call and check; ★ Approve
 * opens the masjid form pre-filled from the request (the Super Admin sets the exact location); ★ Reject with an optional
 * reason. The applicant hears about either by mail; the address itself never reaches this screen.
 */
function Registration() {
  const { id } = Route.useParams();
  const { t } = useTranslation('super');
  const request = useQuery({
    queryKey: ['super', 'registration', id],
    queryFn: ({ signal }) => superApi.registration(id, signal),
  });
  return (
    <SuperFrame title={request.data?.masjidName ?? t('nav.registrations')} section="registrations">
      <RegistrationBody id={id} />
    </SuperFrame>
  );
}

/** The request and its ★ actions — inside SuperFrame, whose StepUpProvider `useStepUp` needs. */
function RegistrationBody({ id }: { readonly id: string }) {
  const { t } = useTranslation('super');
  const { t: tc } = useTranslation('common');
  const { format } = useLocale();
  const navigator = useNavigator();
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const run = useStepUp();
  const [phone, setPhone] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const request = useQuery({
    queryKey: ['super', 'registration', id],
    queryFn: ({ signal }) => superApi.registration(id, signal),
  });
  const fail = (error: unknown) => {
    if (!(error instanceof StepUpCancelled)) toast.show({ message: errorText(error), tone: 'error' });
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['super'] });
  const showPhone = useMutation({
    mutationFn: () => run(() => superApi.registrationPhone(id)),
    onSuccess: (result) => {
      setPhone(result.phone);
    },
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: ({ hijriOffset, ...rest }: MasjidFormResult) =>
      run(() => superApi.approveRegistration(id, { ...rest, ...(hijriOffset === null ? {} : { hijriOffset }) })),
    onSuccess: async (created) => {
      toast.show({ message: t('registrations.approved'), tone: 'success' });
      await refresh();
      navigator.replace(`/super/masjids/${created.id}`);
    },
    onError: fail,
  });
  const reject = useMutation({
    mutationFn: () => run(() => superApi.rejectRegistration(id, reason.trim() || undefined)),
    onSuccess: async () => {
      setRejecting(false);
      toast.show({ message: t('registrations.rejected'), tone: 'success' });
      await refresh();
    },
    onError: fail,
  });

  const data = request.data;
  return (
    <>
      {request.isPending ? (
        <SkeletonText lines={8} />
      ) : !data ? (
        <EmptyState
          illustration={<MasjidTile size="lg" />}
          title={errorText(request.error)}
          action={
            <Button
              variant="outline"
              onPress={() => {
                void request.refetch();
              }}
            >
              {tc('appError.retry')}
            </Button>
          }
        />
      ) : (
        <div className="flex max-w-xl flex-col gap-6">
          <div className="flex items-center gap-3">
            <MasjidTile size="lg" />
            <p className="min-w-0 flex-1 type-callout text-text-secondary">
              {[data.area, data.city, data.state].filter(Boolean).join(', ')}
            </p>
            <Tag tone={data.status === 'open' ? 'sun' : data.status === 'approved' ? 'primary' : 'neutral'}>
              {t(`registrations.${STATUS_KEY[data.status]}`)}
            </Tag>
          </div>

          <dl className="flex flex-col gap-4 rounded-md bg-surface p-4 shadow-e1">
            {data.address ? (
              <Field label={t('form.address')}>
                <span dir="auto">{data.address}</span>
              </Field>
            ) : null}
            <Field label={t('registrations.applicant')}>
              <span dir="auto">{data.applicantName}</span> · {t(`registrations.roles.${data.applicantRole}`)}
            </Field>
            <Field label={t('registrations.language')}>{LANGUAGE[data.uiLocale]}</Field>
            <Field label={t('registrations.received')}>{format.date(new Date(data.createdAt), 'medium')}</Field>
            {data.decidedAt ? (
              <Field label={t('registrations.decided')}>{format.date(new Date(data.decidedAt), 'medium')}</Field>
            ) : null}
            {data.note ? (
              <Field label={t('registrations.note')}>
                <span dir="auto" className="whitespace-pre-line">
                  {data.note}
                </span>
              </Field>
            ) : null}
            {data.rejectReason ? (
              <Field label={t('registrations.reason')}>
                <span dir="auto">{data.rejectReason}</span>
              </Field>
            ) : null}
          </dl>

          <div className="flex flex-col gap-2">
            {data.mapUrl ? (
              <Button
                variant="outline"
                fullWidth
                onPress={() => {
                  window.open(data.mapUrl, '_blank', 'noopener,noreferrer');
                }}
              >
                {t('registrations.mapLink')}
              </Button>
            ) : null}
            {data.status === 'open' ? (
              phone ? (
                <Button
                  variant="secondary"
                  fullWidth
                  onPress={() => {
                    window.location.href = `tel:${phone}`;
                  }}
                >
                  <span dir="ltr">{t('registrations.call', { phone })}</span>
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  fullWidth
                  loading={showPhone.isPending}
                  onPress={() => {
                    showPhone.mutate();
                  }}
                >
                  {t('registrations.showPhone')}
                </Button>
              )
            ) : null}
            {data.masjidId ? (
              <Button
                variant="outline"
                fullWidth
                onPress={() => {
                  navigator.push(`/super/masjids/${data.masjidId ?? ''}`);
                }}
              >
                {t('registrations.openMasjid')}
              </Button>
            ) : null}
          </div>

          {data.status === 'open' && !approving ? (
            <div className="flex flex-col gap-2">
              <Button
                size="lg"
                fullWidth
                onPress={() => {
                  setApproving(true);
                }}
              >
                {t('registrations.approve')}
              </Button>
              <Button
                variant="danger"
                fullWidth
                onPress={() => {
                  setRejecting(true);
                }}
              >
                {t('registrations.reject')}
              </Button>
            </div>
          ) : null}

          {data.status === 'open' && approving ? (
            <section className="flex flex-col gap-3">
              <SectionHeader title={t('registrations.approveTitle')} />
              <InfoNote>{t('registrations.approveHint')}</InfoNote>
              <MasjidForm
                draft={{
                  name: data.masjidName,
                  area: data.area,
                  city: data.city,
                  state: data.state,
                  address: data.address,
                  ...(data.mapUrl ? { location: data.mapUrl } : {}),
                }}
                submitLabel={t('registrations.approveSubmit')}
                busy={approve.isPending}
                error={approve.error && !(approve.error instanceof StepUpCancelled) ? errorText(approve.error) : null}
                onSubmit={(values) => {
                  approve.mutate(values);
                }}
              />
            </section>
          ) : null}
        </div>
      )}

      <Sheet
        open={rejecting}
        onClose={() => {
          setRejecting(false);
        }}
        title={t('registrations.rejectTitle')}
      >
        <div className="flex flex-col gap-4 pb-4">
          <TextArea
            label={t('registrations.rejectReason')}
            optional
            maxLength={300}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <Button
            variant="danger"
            fullWidth
            loading={reject.isPending}
            onPress={() => {
              reject.mutate();
            }}
          >
            {t('registrations.rejectSubmit')}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
