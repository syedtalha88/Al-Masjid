// DECISIONS #214: library search text normalized before letter folding is rewritten once, by the worker at start (the
// system scope may write `content_library`; the migrator user may not read it). Every environment — production
// libraries imported through C8 need it as much as the staging demo.
import { type DbHandle, systemScope } from '@mc/db';
import { refreshLibrarySearchText } from '@mc/db/state';

/**
 * Rewrites stale `search_text` of library entries.
 *
 * @returns how many entries were rewritten (0 once done).
 * @throws whatever the database throws — the caller logs it; search still works, only less well.
 */
export function refreshLibrarySearch(handle: DbHandle): Promise<number> {
  return refreshLibrarySearchText(handle, systemScope());
}
