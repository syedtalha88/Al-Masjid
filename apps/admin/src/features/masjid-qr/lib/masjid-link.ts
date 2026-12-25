// What a masjid's QR code holds and how its follow code is written (07 B3 QR sheet, C3 poster).

/** The follow link the QR opens (04 §6: only `https://<app origin>/m/<code>` is accepted by the app). */
export const followUrl = (appOrigin: string, code: string): string => new URL(`/m/${code}`, appOrigin).toString();

/** "ABCD-EFGH": the follow code as people read it out and type it. */
export const displayCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** WhatsApp with a ready message (a plain link; nothing is sent by us). */
export const whatsappLink = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;

export type ShareOutcome = 'shared' | 'cancelled' | 'unavailable';

/**
 * Opens the phone's share sheet with the QR picture and the follow link; the link alone where files can't be shared.
 *
 * @returns `unavailable` when the browser has no share sheet or refused it (the caller opens WhatsApp instead),
 *   `cancelled` when the person closed it.
 */
export async function shareMasjid(
  target: { readonly title: string; readonly text: string; readonly url: string; readonly picture: File | null },
  nav: Partial<Pick<Navigator, 'share' | 'canShare'>> = navigator,
): Promise<ShareOutcome> {
  if (!nav.share) return 'unavailable';
  const { title, text, url, picture } = target;
  const withPicture = picture ? { title, text: `${text}\n${url}`, files: [picture] } : null;
  const data = withPicture && nav.canShare?.(withPicture) ? withPicture : { title, text, url };
  try {
    await nav.share(data);
    return 'shared';
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'unavailable';
  }
}
