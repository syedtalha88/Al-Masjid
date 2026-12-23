import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMailHold, FIRST_HOLD_MS, MAX_HOLD_MS } from '../src/mail/mail-hold.ts';

// Review of DECISIONS #232, AN5: a login + "log out" loop must not use up the day's mails.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const sent: string[] = [];
  const hold = createMailHold();
  const offer = (key: string, event: string) => {
    hold.offer(key, event, (events, more) => {
      sent.push(`${key}: ${events.join(',')}${more > 0 ? ` +${String(more)}` : ''}`);
      return Promise.resolve();
    });
  };
  return { hold, offer, sent };
}

describe('createMailHold', () => {
  it('the first goes at once; what follows is one mail; quiet again → the next goes at once', () => {
    const { offer, sent } = setup();
    offer('a', '1');
    expect(sent).toEqual(['a: 1']);
    offer('a', '2');
    offer('a', '3');
    offer('b', 'x'); // another address does not wait
    expect(sent).toEqual(['a: 1', 'b: x']);
    vi.advanceTimersByTime(FIRST_HOLD_MS);
    expect(sent).toEqual(['a: 1', 'b: x', 'a: 2,3']);
    offer('b', 'y');
    expect(sent.at(-1)).toBe('b: y');
    vi.advanceTimersByTime(2 * FIRST_HOLD_MS); // nothing new for `a`: its hold is over
    offer('a', '4');
    expect(sent.at(-1)).toBe('a: 4');
  });

  it('a loop all day long costs a handful of mails, and the last one still tells the latest', () => {
    const { offer, sent } = setup();
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      offer('a', String(minute));
      vi.advanceTimersByTime(60_000);
    }
    expect(sent.length).toBeLessThanOrEqual(9);
    expect(sent[1]).toBe('a: 10,11,12,13,14 +9');
    vi.advanceTimersByTime(MAX_HOLD_MS);
    expect(sent.at(-1)).toMatch(/,1439 \+\d+$/);
  });

  it('flush sends what is kept back, once', async () => {
    const { hold, offer, sent } = setup();
    offer('a', '1');
    offer('a', '2');
    offer('b', 'x');
    await hold.flush();
    expect(sent).toEqual(['a: 1', 'b: x', 'a: 2']);
    vi.advanceTimersByTime(MAX_HOLD_MS);
    await hold.flush();
    expect(sent).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
