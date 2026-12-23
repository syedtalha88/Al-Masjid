/**
 * How both PWAs are cut into files (T9.3, F79; `build.rolldownOptions.output.codeSplitting.groups` of Vite).
 *
 * Left alone, the bundler makes one file per set of screens that share a module: 24 files for the start of the app and
 * more than 100 files under 1 kB. Every file costs a request, and small files compress badly. So:
 * - `vendor`: the libraries the start needs. They change rarely, so an update of the app does not load them again.
 * - `base`: our own code the start needs.
 * - `icons`: the glyphs that two or more screens use. One small file instead of one per glyph.
 * Everything else stays with the screens that use it. A common file for buttons, cards and lists was tried: the first
 * screen then loads 6 kB it does not need.
 */
export const CHUNK_GROUPS = [
  { name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: ['$initial' as const], priority: 3 },
  { name: 'base', tags: ['$initial' as const], priority: 2 },
  { name: 'icons', test: /[\\/]packages[\\/]ui[\\/]src[\\/]icons[\\/]/, minShareCount: 2, priority: 1 },
];
