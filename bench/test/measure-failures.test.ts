import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toFormatId } from '@battlelens/core';
import { legalActions, restore, step } from '@battlelens/sim-adapter';
import { buildPositions, measureEvaluations, measurePlayouts, teamsFor } from '../suites/throughput/measure.js';

// Own file, so the mock never reaches the other suites. measure.ts and testkit's randomPlayout both
// import step from this package, so one injected throw lands in either.
vi.mock('@battlelens/sim-adapter', async (importOriginal) => {
  const real = await importOriginal<typeof import('@battlelens/sim-adapter')>();
  return { ...real, step: vi.fn(real.step) };
});

const TIMEOUT = { timeout: 60_000 };
const format = toFormatId('gen9randombattle');
const teams = teamsFor(format);

// Every test starts from the real step, so an injection cannot leak into the next test.
beforeEach(async () => {
  const real = await vi.importActual<typeof import('@battlelens/sim-adapter')>('@battlelens/sim-adapter');
  vi.mocked(step).mockReset();
  vi.mocked(step).mockImplementation(real.step);
});

function onePosition() {
  const built = buildPositions({ format, teams, count: 1, firstSeed: 500 });
  expect(built.errors).toEqual([]);
  const position = built.record.positions[0];
  if (!position) throw new Error('no position was built');
  return position;
}

describe('measureEvaluations failure count', () => {
  it('records one injected throw as failed, names it, and goes on', TIMEOUT, () => {
    const position = onePosition();
    const battle = restore(position.snapshot);
    const joint = legalActions(battle, 'p1', 'omniscient').length * legalActions(battle, 'p2', 'omniscient').length;
    vi.mocked(step).mockClear();
    vi.mocked(step).mockImplementationOnce(() => {
      throw new Error('injected');
    });
    const { record, errors } = measureEvaluations([position], 1);
    const entry = record.perPosition[0];
    expect(entry?.failed).toBe(1);
    expect(entry?.evaluations).toBe(joint - 1);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('position 0');
    expect(errors[0]?.message).toContain('p1 {');
    expect(errors[0]?.message).toContain('p2 {');
    expect(errors[0]?.message).toContain('seed number 0');
    expect(errors[0]?.message).toContain('injected');
    expect(vi.mocked(step)).toHaveBeenCalledTimes(joint);
  });

  it('control: without injection nothing fails', TIMEOUT, () => {
    const { record, errors } = measureEvaluations([onePosition()], 1);
    expect(errors).toEqual([]);
    expect(record.perPosition[0]?.failed).toBe(0);
  });
});

describe('measurePlayouts failure count', () => {
  it('a playout that fails mid-game adds nothing but its failure', TIMEOUT, () => {
    const alone = measurePlayouts({ format, teams, seeds: [2] });
    expect(alone.errors).toEqual([]);
    const real = vi.mocked(step).getMockImplementation();
    let calls = 0;
    vi.mocked(step).mockImplementation((battle, actions) => {
      calls++;
      if (calls === 5) throw new Error('injected');
      return real?.(battle, actions);
    });
    const { record, errors } = measurePlayouts({ format, teams, seeds: [1, 2] });
    expect(record.failed).toBe(1);
    expect(record.playouts).toBe(1);
    expect(record.ended).toBe(alone.record.ended);
    expect(record.decisions).toBe(alone.record.decisions);
    expect(record.turns).toBe(alone.record.turns);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('seed 1');
    expect(errors[0]?.message).toContain('injected');
  });

  it('control: without injection nothing fails', TIMEOUT, () => {
    const { record, errors } = measurePlayouts({ format, teams, seeds: [1, 2] });
    expect(errors).toEqual([]);
    expect(record.failed).toBe(0);
    expect(record.playouts).toBe(2);
  });
});
