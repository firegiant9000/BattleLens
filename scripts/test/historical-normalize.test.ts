import { describe, expect, it } from 'vitest';
import { normalize } from '../historical-normalize.mjs';

// The seven cases of the reference self-test (battlelens-stage0-reference.zip, historical-normalize.selftest.mjs).
const lf =
  'A: 16 assertions passed\nidle: 18.4 playouts/s over 40 games\nsnapshot 0.4 ms each, restore 0.7 ms each\nexit 0\n';

describe('historical output normalisation', () => {
  it('gives the same text for a CRLF capture and an LF capture', () => {
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(crlf).not.toBe(lf);
    expect(normalize(crlf)).toBe(normalize(lf));
  });

  it('masks timing values and drops the exit trailer', () => {
    expect(normalize(lf)).toBe(
      'A: 16 assertions passed\nidle: <T> playouts/s over 40 games\nsnapshot <T> ms each, restore <T> ms each',
    );
  });

  it('does not see a different timing value as a difference', () => {
    expect(normalize(lf.replace('18.4', '7'))).toBe(normalize(lf));
  });

  it('still compares the rest of a timing line', () => {
    expect(normalize(lf.replace('over 40 games', 'over 41 games'))).not.toBe(normalize(lf));
  });

  it('detects a one-character change', () => {
    expect(normalize(lf.replace('16 assertions', '15 assertions'))).not.toBe(normalize(lf));
  });

  it('trims trailing whitespace and trailing blank lines', () => {
    expect(normalize('x   \n\n\n')).toBe('x');
  });

  it('drops only a line that is nothing but the exit trailer', () => {
    expect(normalize('exit 0 reached')).toBe('exit 0 reached');
  });
});
