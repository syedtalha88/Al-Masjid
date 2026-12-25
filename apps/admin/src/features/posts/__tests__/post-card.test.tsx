// @vitest-environment jsdom
// Who posted it, on a card in My Posts (F120): the name, "a former admin", or no line at all (a community member's list).
import type { AdminItem } from '@mc/shared/contracts';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PostCard } from '../components/PostParts.tsx';

vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string, values?: { name?: string }) => `${key}(${values?.name ?? ''})` }),
  useLocale: () => ({ locale: 'en', format: { relative: () => 'a while ago' } }),
}));
vi.mock('@mc/ui/navigation', () => ({ useNavigator: () => ({ push: vi.fn() }) }));
vi.mock('@mc/ui/content', () => ({
  FeedItemCard: () => null,
  ItemIcon: () => null,
  itemKind: () => 'announcement',
  itemTitle: () => 'Test title',
}));

const NOW = new Date('2026-11-04T06:30:00Z');
const row = (author?: AdminItem['author']): AdminItem => ({
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  status: 'deleted',
  updatedAt: NOW.toISOString(),
  ...(author ? { author } : {}),
  item: {
    publicId: 'p1',
    masjidId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    type: 'announcement',
    audience: 'everyone',
    isImportant: false,
    publishedAt: NOW.toISOString(),
  },
});
const authorLine = (author?: AdminItem['author']) => {
  const nothing = () => undefined;
  const { container } = render(
    <PostCard
      row={row(author)}
      templates={[]}
      now={NOW}
      editable={false}
      deletable={false}
      onView={nothing}
      onEdit={nothing}
      onDelete={nothing}
    />,
  );
  return container.querySelector('[data-post-author]')?.textContent;
};

afterEach(cleanup);

describe('PostCard: the author (F120)', () => {
  it('says the name, or that it was a former admin', () => {
    expect(authorLine({ name: 'Test Owner' })).toBe('posts.by(Test Owner)');
    expect(authorLine({ name: null })).toBe('posts.byFormer()');
  });

  it('has no such line when the server sends no author', () => {
    expect(authorLine()).toBeUndefined();
  });
});
