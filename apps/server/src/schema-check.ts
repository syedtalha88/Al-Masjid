/** Exit codes of `check-schema.mjs`; `deploy.sh --check-schema` tells them apart. */
export const SCHEMA_EXIT = {
  inSync: 0,
  /** The check did not run (also Node's own code for a missing file or a crash): nothing is known. */
  notRun: 1,
  drifted: 3,
} as const;

/**
 * Runs the comparison and prints the result.
 *
 * @param check - returns one line per difference (empty = in sync); rejects when the database can't be read.
 * @param database - its name, for the output.
 * @param print - writes one line.
 * @returns the exit code ({@link SCHEMA_EXIT}). An error prints only its class: driver messages can name hosts and users.
 */
export async function runSchemaCheck(
  check: () => Promise<readonly string[]>,
  database: string,
  print: (line: string) => void,
): Promise<number> {
  try {
    const drift = await check();
    if (drift.length === 0) {
      print(`check-schema — ${database} matches the schema`);
      return SCHEMA_EXIT.inSync;
    }
    print(`check-schema — ${database} drifted:`);
    for (const line of drift) print(`  ${line}`);
    return SCHEMA_EXIT.drifted;
  } catch (error) {
    print(`check-schema — not checked (${error instanceof Error ? error.name : 'unknown error'})`);
    return SCHEMA_EXIT.notRun;
  }
}
