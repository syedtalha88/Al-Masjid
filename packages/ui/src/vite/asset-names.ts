/**
 * Which round of file names the builds of both apps use. **After somebody was inside the server, add 1**
 * (`docs/runbooks/SERVER_LOST.md`, part B, DECISIONS #239).
 *
 * The files under `/assets/` are kept by phones for a year under their name. The name comes from the content, so a new
 * build alone gives most files their old name again (the libraries, for example), and a phone that got a changed file from
 * the stranger would go on using it. A new round gives every file a name that no phone has ever asked for.
 */
export const ASSET_ROUND = 1;

/** The file name patterns for `build.rolldownOptions.output`. */
export function assetNames(round: number = ASSET_ROUND) {
  const name = `assets/[name]-[hash]${round === 1 ? '' : `-r${String(round)}`}`;
  return { entryFileNames: `${name}.js`, chunkFileNames: `${name}.js`, assetFileNames: `${name}[extname]` };
}
