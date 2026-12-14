// QR codes in admin photos (04 R1 "admin-uploaded QR images not accepted", F68 / security review #160 M2, DECISIONS
// #161 (b), #193): a drive cover or notice photo showing a payment QR would route donations around the change-lock, so
// every admin photo is checked once at upload. ZXing-C++ (zxing-wasm, reader build) runs on the sanitized master's
// pixels; its .wasm is loaded from node_modules — never a CDN — and checked against the package's own SHA-256.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { prepareZXingModule, readBarcodes, ZXING_WASM_SHA256 } from 'zxing-wasm/reader';

let loading: Promise<void> | undefined;

async function loadReader(): Promise<void> {
  const path = fileURLToPath(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  const bytes = await readFile(path);
  if (createHash('sha256').update(bytes).digest('hex') !== ZXING_WASM_SHA256) {
    throw new Error('zxing reader .wasm does not match its package (SHA-256)');
  }
  const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
}

/**
 * Whether an image shows a readable QR code.
 *
 * @param rgba - 4 bytes per pixel, `width × height` pixels (sharp `.ensureAlpha().raw()`).
 * @returns true when at least one valid QR code is found (any content — a code to anywhere is refused).
 * @throws Error when the reader cannot be loaded (missing or tampered .wasm) — the upload fails rather than skip the check.
 */
export async function containsQrCode(rgba: Uint8Array, width: number, height: number): Promise<boolean> {
  loading ??= loadReader();
  try {
    await loading;
  } catch (error) {
    loading = undefined; // try again on the next upload
    throw error;
  }
  const pixels = { data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height };
  // zxing-wasm reads a plain `{ data, width, height }` (RGBA) as its ImageData in Node (no DOM there).
  const results = await readBarcodes(pixels, {
    formats: ['QRCode'],
    maxNumberOfSymbols: 1,
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
  });
  return results.some((result) => result.isValid);
}
