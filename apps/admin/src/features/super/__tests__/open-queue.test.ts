import type { QueueTargetView } from '@mc/shared/contracts';
import type { LegalOrderList } from '@mc/shared/contracts/legal-orders';
import { describe, expect, it } from 'vitest';

import { openQueue } from '../lib/open-queue.ts';

// F106 (07 C5, DECISIONS #261): what has the shortest legal deadline is on top of "Open", without a filter.
const at = (hour: number) => `2026-12-26T${String(hour).padStart(2, '0')}:00:00.000Z`;
const report = (targetId: string, urgent: boolean, hour: number): QueueTargetView => ({
  targetType: 'item',
  targetId,
  masjid: { id: 'm1', name: 'Test Masjid', removals90d: 0 },
  urgent,
  dueAt: at(hour),
  reports: [],
});
const order = (
  id: string,
  status: LegalOrderList['orders'][number]['status'],
  hour: number,
): LegalOrderList['orders'][number] => ({
  id,
  authority: 'Test Authority',
  referenceNo: `TEST/${id}`,
  receivedAt: at(0),
  dueAt: at(hour),
  targetType: 'other',
  targetId: 'placeholder',
  summary: 'Test order summary',
  actionLog: [],
  status,
  hasDocument: false,
  createdAt: at(0),
});
const ids = (entries: ReturnType<typeof openQueue>) =>
  entries.map((entry) => (entry.kind === 'legal' ? entry.order.id : entry.target.targetId));

describe('openQueue', () => {
  it('legal orders and urgent reports first, by deadline; then the other reports, by deadline', () => {
    const targets = [
      report('plain-late', false, 9),
      report('plain-early', false, 1),
      report('urgent-late', true, 8),
      report('urgent-early', true, 4),
    ];
    const orders = [order('order-late', 'received', 7), order('order-early', 'received', 3)];
    expect(ids(openQueue(targets, orders))).toEqual([
      'order-early',
      'urgent-early',
      'order-late',
      'urgent-late',
      'plain-early',
      'plain-late',
    ]);
  });

  it('leaves out orders whose clock has stopped', () => {
    const orders = [order('a', 'actioned', 1), order('b', 'contested', 1), order('c', 'closed', 1)];
    expect(openQueue([], orders)).toEqual([]);
  });
});
