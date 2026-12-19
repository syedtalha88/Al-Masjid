// A home group's features (demo plan D3, DECISIONS #197): one large row per feature — its icon, name and a one-line
// "what it is for" — so an admin who doesn't know where something lives can read their way to it. A tap closes the
// sheet and opens the feature.
import { useTranslation } from '@mc/i18n/react';
import { IconCircle, Sheet } from '@mc/ui/components';
import { CaretRightIcon } from '@mc/ui/icons';
import { Pressable } from '@mc/ui/motion';

import type { Tile, TileGroup } from '../tiles.tsx';

export interface GroupSheetProps {
  readonly group: TileGroup | null;
  readonly onClose: () => void;
  readonly onOpen: (tile: Tile) => void;
}

export function GroupSheet({ group, onClose, onOpen }: GroupSheetProps) {
  const { t } = useTranslation('admin');
  return (
    <Sheet open={group !== null} onClose={onClose} title={group ? t(`home.groups.${group.key}`) : ''}>
      <ul className="flex flex-col gap-2 pb-4" data-group-sheet={group?.key}>
        {group?.tiles.map((tile) => (
          <li key={tile.key}>
            <Pressable
              kind="card"
              className="flex min-h-[72px] w-full items-center gap-4 rounded-md bg-surface-muted px-4 py-3 text-start"
              onPress={() => {
                onOpen(tile);
              }}
            >
              <IconCircle tone={tile.tone} size={48}>
                {tile.icon}
              </IconCircle>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="type-headline text-text">{t(`home.tiles.${tile.key}`)}</span>
                <span className="type-footnote text-text-secondary">{t(`home.tileHints.${tile.key}`)}</span>
              </span>
              <CaretRightIcon size={20} className="shrink-0 text-text-tertiary rtl:-scale-x-100" />
            </Pressable>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
