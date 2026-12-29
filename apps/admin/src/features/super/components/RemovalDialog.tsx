import { useTranslation } from '@mc/i18n/react';
import { MODERATION_CATEGORIES, type ModerationCategory } from '@mc/shared/compliance';
import type { RemoveItemRequest } from '@mc/shared/contracts';
import { Dialog, Select, TextArea } from '@mc/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { CATEGORY_KEY } from '../../posts/lib/category.ts';
import { superApi } from '../api/super-api.ts';

export interface RemovalDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  readonly title: string;
  /** What happens to it. */
  readonly body: string;
  readonly onClose: () => void;
  readonly onRemove: (removal: RemoveItemRequest) => void;
}

/**
 * ★ Remove (07 C5): the category the masjid sees and a private note; for a legal order the order is named (open ones only,
 * T8.5) — logged on it, which stops its clock. Mount it with a new `key` per opening to start empty.
 */
export function RemovalDialog({ open, loading, title, body, onClose, onRemove }: RemovalDialogProps) {
  const { t } = useTranslation('super');
  const { t: ta } = useTranslation('admin');
  const [category, setCategory] = useState<ModerationCategory | null>(null);
  const [note, setNote] = useState('');
  const [orderId, setOrderId] = useState<string | null>(null);
  const orders = useQuery({
    queryKey: ['super', 'legal-orders'],
    queryFn: ({ signal }) => superApi.legalOrders(signal),
    enabled: open && category === 'legal_order',
  });
  const openOrders = (orders.data?.orders ?? []).filter((order) => order.status !== 'closed');
  return (
    <Dialog
      open={open}
      destructive
      loading={loading}
      onClose={onClose}
      title={title}
      body={
        <div className="flex flex-col gap-4">
          <p className="type-body text-text">{body}</p>
          <Select
            label={t('reports.removeCategory')}
            value={category}
            onChange={setCategory}
            options={MODERATION_CATEGORIES.map((value) => ({ value, label: ta(CATEGORY_KEY[value]) }))}
          />
          {category === 'legal_order' ? (
            <Select
              label={t('reports.legalOrder')}
              placeholder={orders.isPending ? t('reports.legalOrderLoading') : t('reports.legalOrderNone')}
              value={orderId}
              onChange={setOrderId}
              options={openOrders.map((order) => ({
                value: order.id,
                label: `${order.referenceNo} · ${order.authority}`,
              }))}
            />
          ) : null}
          <TextArea
            label={t('reports.removeNote')}
            optional
            dir="auto"
            maxLength={500}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </div>
      }
      confirmLabel={`${t('reports.remove')} ★`}
      onConfirm={() => {
        if (!category) return;
        onRemove({
          category,
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(category === 'legal_order' && orderId ? { legalOrderId: orderId } : {}),
        });
      }}
    />
  );
}
