import { AUDIO_MAX_BYTES, IMAGE_MAX_BYTES, LIBRARY_IMPORT_MAX_BYTES } from '@mc/shared/contracts';
import { LEGAL_DOCUMENT_MAX_BYTES } from '@mc/shared/contracts/legal-orders';
import { ProblemError } from '@mc/shared/http';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { masjidApi } from '../../home/api/masjid-api.ts';
import { superApi } from '../../super/api/super-api.ts';
import { fileForm } from '../lib/file-form.ts';

/** A file of `size` bytes, without the memory. */
const fileOf = (size: number): Blob => Object.defineProperty(new Blob(['x']), 'size', { value: size });
const TOO_LARGE = { status: 413, problem: { code: 'PAYLOAD_TOO_LARGE' } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the size of a file is checked before it is sent', () => {
  it('exactly the limit passes, one byte more is refused like the API does', () => {
    const file = new File(['abc'], 'a.png');
    expect(fileForm(file, 3).get('file')).toMatchObject({ name: 'a.png', size: 3 });
    expect(fileForm(file, 3, 'b.png').get('file')).toMatchObject({ name: 'b.png' });
    expect(() => fileForm(file, 2)).toThrow(ProblemError);
  });

  it.each<[string, number, (file: Blob) => Promise<unknown>]>([
    ['a voice note', AUDIO_MAX_BYTES, (file) => masjidApi.uploadAudio('m1', file, 2, [0])],
    ['a notice photo', IMAGE_MAX_BYTES, (file) => masjidApi.uploadImage('m1', file)],
    ['a masjid photo', IMAGE_MAX_BYTES, (file) => masjidApi.uploadMasjidPhoto('m1', file)],
    ['a masjid photo by the Super Admin', IMAGE_MAX_BYTES, (file) => superApi.uploadMasjidPhoto('m1', file, 'a')],
    ['a legal document', LEGAL_DOCUMENT_MAX_BYTES, (file) => superApi.uploadLegalDocument('o1', file, 'a')],
    ['a library file, check', LIBRARY_IMPORT_MAX_BYTES, (file) => superApi.libraryDryRun(file, 'a')],
    ['a library file', LIBRARY_IMPORT_MAX_BYTES, (file) => superApi.libraryImport(file, 'a')],
  ])('%s', async (_name, maxBytes, send) => {
    const sent = vi.fn(() => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', sent);
    await expect(send(fileOf(maxBytes + 1))).rejects.toMatchObject(TOO_LARGE);
    expect(sent).not.toHaveBeenCalled();
    await expect(send(fileOf(maxBytes))).rejects.toMatchObject({ kind: 'network' });
    expect(sent).toHaveBeenCalledOnce();
  });
});
