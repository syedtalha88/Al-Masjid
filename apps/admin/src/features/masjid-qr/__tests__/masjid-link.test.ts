import { describe, expect, it, vi } from 'vitest';

import { displayCode, followUrl, shareMasjid, whatsappLink } from '../lib/masjid-link.ts';

const TARGET = { title: 'Test Masjid', text: 'Follow', url: 'https://app.example.com/m/TESTA001' };
const PICTURE = new File(['x'], 'qr.png', { type: 'image/png' });

describe('masjid QR sheet (DECISIONS #251)', () => {
  it('link, code and WhatsApp message', () => {
    expect(followUrl('https://app.example.com', 'TESTA001')).toBe(TARGET.url);
    expect(displayCode('TESTA001')).toBe('TEST-A001');
    expect(whatsappLink('a b\nc')).toBe('https://wa.me/?text=a%20b%0Ac');
  });

  it('shares the picture with the link in its text; the link alone where files are refused', async () => {
    const share = vi.fn(() => Promise.resolve());
    await expect(shareMasjid({ ...TARGET, picture: PICTURE }, { share, canShare: () => true })).resolves.toBe('shared');
    expect(share).toHaveBeenLastCalledWith({
      title: TARGET.title,
      text: `Follow\n${TARGET.url}`,
      files: [PICTURE],
    });
    await shareMasjid({ ...TARGET, picture: PICTURE }, { share, canShare: () => false });
    expect(share).toHaveBeenLastCalledWith(TARGET);
    await shareMasjid({ ...TARGET, picture: null }, { share });
    expect(share).toHaveBeenLastCalledWith(TARGET);
  });

  it('no share sheet, a closed one, a refused one', async () => {
    const failing = (name: string) => ({ share: () => Promise.reject(new DOMException('no', name)) });
    await expect(shareMasjid({ ...TARGET, picture: null }, {})).resolves.toBe('unavailable');
    await expect(shareMasjid({ ...TARGET, picture: null }, failing('AbortError'))).resolves.toBe('cancelled');
    await expect(shareMasjid({ ...TARGET, picture: null }, failing('NotAllowedError'))).resolves.toBe('unavailable');
  });
});
