import { describe, expect, it } from 'vitest';

import { assetNames } from '../src/vite/asset-names.ts';

describe('assetNames (DECISIONS #239)', () => {
  it('round 1 has the usual names', () => {
    expect(assetNames(1)).toEqual({
      entryFileNames: 'assets/[name]-[hash].js',
      chunkFileNames: 'assets/[name]-[hash].js',
      assetFileNames: 'assets/[name]-[hash][extname]',
    });
  });

  it('every later round gives every kind of file another name, still under /assets/', () => {
    const [first, second, third] = [1, 2, 3].map((round) => Object.values(assetNames(round)));
    expect(new Set([...(first ?? []), ...(second ?? []), ...(third ?? [])]).size).toBe(6); // JS twice the same pattern
    expect(second).toEqual([
      'assets/[name]-[hash]-r2.js',
      'assets/[name]-[hash]-r2.js',
      'assets/[name]-[hash]-r2[extname]',
    ]);
  });
});
