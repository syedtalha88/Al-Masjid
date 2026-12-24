import { describe, expect, it } from 'vitest';

import { runSchemaCheck, SCHEMA_EXIT } from '../src/schema-check.ts';

const run = async (check: () => Promise<readonly string[]>) => {
  const lines: string[] = [];
  const code = await runSchemaCheck(check, 'masjid_connect', (line) => lines.push(line));
  return { code, output: lines.join('\n') };
};

describe('check-schema.mjs (F95)', () => {
  it('in sync: 0 and one line', async () => {
    expect(await run(() => Promise.resolve([]))).toEqual({
      code: SCHEMA_EXIT.inSync,
      output: 'check-schema — masjid_connect matches the schema',
    });
  });

  it('differences: 3, each on its own line', async () => {
    const { code, output } = await run(() =>
      Promise.resolve(['v_pub_payment_profiles: view definition differs', 'posts: index x is missing']),
    );
    expect(code).toBe(SCHEMA_EXIT.drifted);
    expect(output).toContain(
      'drifted:\n  v_pub_payment_profiles: view definition differs\n  posts: index x is missing',
    );
  });

  it('a database that does not answer: 1, never "matches", and no text of the driver (it can name host and user)', async () => {
    const { code, output } = await run(() => Promise.reject(new Error('mc_migrator@cluster0.example.net refused')));
    expect(code).toBe(SCHEMA_EXIT.notRun);
    expect(output).toBe('check-schema — not checked (Error)');
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case is a rejection without an Error
    expect((await run(() => Promise.reject('text'))).output).toContain('unknown error');
  });

  it('the exit codes stay apart: Node itself ends with 1 for a missing file or a crash', () => {
    expect(new Set(Object.values(SCHEMA_EXIT)).size).toBe(3);
    expect(SCHEMA_EXIT.notRun).toBe(1);
  });
});
