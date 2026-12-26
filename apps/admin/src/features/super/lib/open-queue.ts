// C5 "Open" (07 C5, F106, DECISIONS #261): legal orders and reports in one queue, so that no filter is needed to find
// what must be done first.
import type { QueueTargetView } from '@mc/shared/contracts';
import type { LegalOrderList } from '@mc/shared/contracts/legal-orders';

type LegalOrder = LegalOrderList['orders'][number];

export type OpenQueueEntry =
  | { readonly kind: 'legal'; readonly order: LegalOrder }
  | { readonly kind: 'report'; readonly target: QueueTargetView };

const isFirst = (entry: OpenQueueEntry) => entry.kind === 'legal' || entry.target.urgent;
const dueOf = (entry: OpenQueueEntry) => Date.parse(entry.kind === 'legal' ? entry.order.dueAt : entry.target.dueAt);

/**
 * The open queue: legal orders whose clock runs (`received`) and urgent reports first, then the other reports; each
 * part by its deadline, the earliest on top.
 *
 * @param targets - the reported posts and masjids with open reports.
 * @param orders - the legal orders register; an order that was acted on, contested or closed has no deadline and is
 *   left out (it stays on C7).
 * @returns the entries in the order to work on them. Never throws.
 */
export function openQueue(targets: readonly QueueTargetView[], orders: readonly LegalOrder[]): OpenQueueEntry[] {
  const entries: OpenQueueEntry[] = [
    ...orders.filter((order) => order.status === 'received').map((order) => ({ kind: 'legal' as const, order })),
    ...targets.map((target) => ({ kind: 'report' as const, target })),
  ];
  return entries.sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)) || dueOf(a) - dueOf(b));
}
