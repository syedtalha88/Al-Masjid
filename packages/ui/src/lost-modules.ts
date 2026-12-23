/**
 * Lets a reload bring back a file of the app that got lost on the network (T9.3, DECISIONS #236).
 *
 * WebKit (iPhone) remembers a failed `<link rel="modulepreload">` and answers the next `import()` of that file from this
 * memory, also after a reload: it never asks the network again, so "Try again" failed until the app was closed. Vite
 * adds such a link for every screen that loads later. Asking for the file once with `fetch` clears the memory, even if
 * that request fails as well. The other browsers forget by themselves; there it is one spare request.
 *
 * Runs first in `/boot.js` (`mcLocaleBoot({ before })`), serialized with `toString`: it must stay self-contained.
 */
export function askAgainForLostModules(): void {
  const onError = ({ target }: Event) => {
    if (!(target instanceof HTMLLinkElement) || target.rel !== 'modulepreload') return;
    fetch(target.href).catch(() => {
      // Still no network: the request was the point, not its answer.
    });
  };
  addEventListener('error', onError, true); // the event of an element does not bubble
}
