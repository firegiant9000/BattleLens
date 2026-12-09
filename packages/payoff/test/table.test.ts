import { describe, expect, it } from 'vitest';
import { AdapterError, IllegalChoiceError } from '@battlelens/core';
import type { Action, SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { choose, legalActions, rebuild, requestOf, statusOf, truthOf } from '@battlelens/sim-adapter';
import type { PositionSet } from '@battlelens/sim-adapter';
import { tierSize } from '@battlelens/testkit';
import { describeView } from '../src/describe.js';
import { payoffTable, sampleSeed } from '../src/table.js';
import type { CellOutcome } from '../src/table.js';
import { play } from './played.js';
import type { Position } from './played.js';

const positions = play(tierSize({ smoke: 3, full: 12 }), tierSize({ smoke: 30, full: 60 }));
const moves = positions.filter((p) => p.view.requestKind === 'move');
const other = (side: SideId): SideId => (side === 'p1' ? 'p2' : 'p1');
const SEED = 5150;

function plainRow(a: Action): Action {
  return a.kind === 'default' ? { kind: 'default' } : a.kind === 'switch' ? { kind: 'switch', slot: a.slot } : { ...a };
}

describe('sampleSeed', () => {
  it('is four 16-bit integers, the same for the same inputs, and another for another sample', () => {
    expect(sampleSeed(SEED, 0)).toEqual(sampleSeed(SEED, 0));
    expect(sampleSeed(SEED, 0)).not.toEqual(sampleSeed(SEED, 1));
    expect(sampleSeed(SEED + 1, 0)).not.toEqual(sampleSeed(SEED, 0));
    for (const v of sampleSeed(SEED, 3)) expect(Number.isInteger(v) && v >= 0 && v <= 0xffff).toBe(true);
    expect(() => sampleSeed(1.5, 0)).toThrow(TypeError);
    expect(() => sampleSeed(1, -1)).toThrow(TypeError);
  });

  it('is pinned', () => {
    expect(sampleSeed(5150, 0)).toEqual([45634, 1432, 59666, 38023]);
  });
});

describe('payoffTable', () => {
  it('each cell is what rebuild, choose and the turn give with the same seed', { timeout: 60_000 }, () => {
    const position = moves.find((p) => p.view.legalActions.length >= 4) as Position;
    const { view, sets } = position;
    const table = payoffTable(view, [sets, sets], {}, SEED);
    const foe = other(view.side);
    table.samples.forEach((sample, s) => {
      table.rows.forEach((row, r) => {
        sample.columns.forEach((column, c) => {
          const battle = rebuild(describeView(view, sets, sampleSeed(SEED, s)));
          let expected: CellOutcome | null = null;
          try {
            choose(battle, view.side, row);
          } catch (error) {
            if (!(error instanceof IllegalChoiceError) || error.side !== view.side) throw error;
            expected = { refused: true, reason: error.reason };
          }
          if (expected === null) {
            choose(battle, foe, column);
            for (let step = 0; step < 10 && !statusOf(battle).ended; step++) {
              const forced = (['p1', 'p2'] as const).filter((side) => {
                const request = requestOf(battle, side);
                return request !== null && 'forceSwitch' in (JSON.parse(request) as object);
              });
              for (const side of forced) choose(battle, side, legalActions(battle, side, 'omniscient')[0] as Action);
            }
            const truth = truthOf(battle);
            const status = statusOf(battle);
            const outcome = (side: SideId) =>
              truth.sides[side].team.map((p) => ({
                name: p.name,
                hp: p.hp,
                maxHp: p.maxHp,
                status: p.status,
                fainted: p.fainted,
                active: truth.sides[side].active?.name === p.name,
              }));
            expected = { refused: false, ended: status.ended, winner: status.winner, looking: outcome(view.side), opposing: outcome(foe) };
          }
          expect(sample.cells[r]?.[c]).toEqual(expected);
        });
      });
    });
  });

  it("the rows are the view's legal actions and the columns the opposing moves and switches of each sample", { timeout: 60_000 }, () => {
    const position = moves.find((p) => {
      const foe = p.view.tracked.sides[other(p.view.side)];
      return foe.activeIndex !== null && (p.sets[foe.activeIndex] as PositionSet).moves.length === 4;
    }) as Position;
    const { view, sets } = position;
    const foe = view.tracked.sides[other(view.side)];
    const index = foe.activeIndex as number;
    const shorter = sets.map((set, i) => (i === index ? { ...set, moves: set.moves.slice(0, 3) } : set));
    const table = payoffTable(view, [sets, shorter], {}, SEED);
    expect(table.side).toBe(view.side);
    expect(table.rows).toEqual(view.legalActions.map(plainRow));
    for (const row of table.rows) expect('possiblyIllegal' in row).toBe(false);
    const [full, cut] = table.samples;
    expect(full?.columns).not.toEqual(cut?.columns);
    expect(full?.columns).toContainEqual({ kind: 'move', slot: 4 });
    expect(cut?.columns).not.toContainEqual({ kind: 'move', slot: 4 });
    const benched = foe.team.filter((p, i) => i !== index && !p.fainted).length;
    for (const sample of table.samples) {
      expect(sample.cells.length).toBe(table.rows.length);
      for (const column of sample.columns) {
        expect(column.kind === 'move' || column.kind === 'switch').toBe(true);
        expect('modifier' in column).toBe(false);
      }
      const switches = sample.columns.filter((c) => c.kind === 'switch');
      expect(switches.length).toBe(benched);
      for (const c of switches) expect((c as { slot: number }).slot).toBeLessThanOrEqual(foe.team.length);
      for (const cells of sample.cells) expect(cells.length).toBe(sample.columns.length);
    }
  });

  it('the table equals its own JSON copy, and the same inputs give the same table', { timeout: 60_000 }, () => {
    const { view, sets } = moves[0] as Position;
    const table = payoffTable(view, [sets, sets], {}, SEED);
    expect(table).toEqual(JSON.parse(JSON.stringify(table)));
    expect(payoffTable(view, [sets, sets], {}, SEED)).toEqual(table);
  });

  it('where a set traps the looking side, its switch rows are recorded as refused', { timeout: 120_000 }, () => {
    let checked = 0;
    for (const { view, sets } of moves) {
      const foe = view.tracked.sides[other(view.side)];
      const active = foe.activeIndex === null ? undefined : foe.team[foe.activeIndex];
      if (active === undefined || active.ability !== null && active.ability !== undefined) continue;
      if (!view.legalActions.some((a) => a.kind === 'switch') || view.activeRequest === null) continue;
      const trapping = sets.map((set, i) => (i === foe.activeIndex ? { ...set, ability: 'arenatrap' } : set));
      const trapped: PlayerView = { ...view, activeRequest: { ...view.activeRequest, maybeTrapped: true } };
      const table = payoffTable(trapped, [trapping], {}, SEED);
      const sample = table.samples[0]!;
      const switchRows = table.rows.flatMap((row, r) => (row.kind === 'switch' ? [r] : []));
      const anyRefused = switchRows.some((r) => sample.cells[r]!.some((cell) => cell.refused));
      if (!anyRefused) continue; // the looking Pokémon is not grounded, or holds a Shed Shell: no switch row is refused
      for (const r of switchRows) {
        for (const cell of sample.cells[r]!) {
          expect(cell.refused && cell.reason.length > 0).toBe(true);
        }
      }
      const moveRows = table.rows.flatMap((row, r) => (row.kind === 'move' ? [r] : []));
      expect(moveRows.some((r) => sample.cells[r]!.some((cell) => !cell.refused))).toBe(true);
      checked++;
      if (checked === 2) break;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('a rebuild that throws makes payoffTable throw position-exception', () => {
    const { view, sets } = moves[0] as Position;
    const foe = view.tracked.sides[other(view.side)];
    const bad = sets.map((set, i) => (i === foe.activeIndex ? { ...set, moves: ['notamoveatall', ...set.moves.slice(1)] } : set));
    let thrown: unknown;
    try {
      payoffTable(view, [bad], {}, SEED);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AdapterError);
    expect((thrown as AdapterError).reason).toBe('position-exception');
    expect((thrown as AdapterError).cause).toBeDefined();
    // The message carries the cause's text, so a record of the throw names the cause.
    let inner: unknown = (thrown as AdapterError).cause;
    while (inner instanceof Error && inner.cause instanceof Error) inner = inner.cause;
    expect((thrown as AdapterError).message.endsWith(`: ${(inner as Error).message}`)).toBe(true);
  });

  it('when the last opposing Pokémon that has appeared faints, the cell holds an outcome and the battle has not ended', { timeout: 60_000 }, () => {
    const position = moves.find((p) => p.view.tracked.sides[other(p.view.side)].team.length === 1) as Position;
    const { view, sets } = position;
    const foeSide = other(view.side);
    const foe = view.tracked.sides[foeSide];
    const weak: PlayerView = {
      ...view,
      tracked: {
        ...view.tracked,
        sides: {
          ...view.tracked.sides,
          [foeSide]: { ...foe, size: 5, team: foe.team.map((p) => ({ ...p, hp: 1 })) },
        },
      },
    };
    const table = payoffTable(weak, [sets], {}, SEED);
    const cells = table.samples[0]!.cells.flat();
    const dead = cells.filter((cell) => !cell.refused && cell.opposing[0]!.fainted);
    expect(dead.length).toBeGreaterThan(0);
    for (const cell of dead) expect(cell).toMatchObject({ refused: false, ended: false, winner: null });
  });

  it('refuses an option and an empty list of samples', () => {
    const { view, sets } = moves[0] as Position;
    expect(() => payoffTable(view, [], {}, SEED)).toThrow(TypeError);
    expect(() => payoffTable(view, [sets], { depth: 1 } as never, SEED)).toThrow(TypeError);
  });

  it('a seed that is not an integer from 0 to 2^32 - 1 is a TypeError, not a position exception', () => {
    const { view, sets } = moves[0] as Position;
    for (const seed of [1.5, -1, 2 ** 32, Number.NaN]) {
      expect(() => payoffTable(view, [sets], {}, seed)).toThrow(TypeError);
    }
  });

  it('a forced switch is answered inside a cell: a fainted active is replaced by another Pokémon', { timeout: 600_000 }, () => {
    let answered = 0;
    for (const { view, sets } of moves) {
      const table = payoffTable(view, [sets], {}, SEED);
      const before = truthOf(rebuild(describeView(view, sets, sampleSeed(SEED, 0)))).sides;
      for (const cell of table.samples[0]!.cells.flat()) {
        if (cell.refused) continue;
        for (const [side, team] of [[view.side, cell.looking], [other(view.side), cell.opposing]] as const) {
          const was = before[side].active;
          const now = team.find((p) => p.active);
          if (was !== null && now !== undefined && now.name !== was.name && team.find((p) => p.name === was.name)?.fainted === true) answered++;
        }
      }
      if (answered > 0) break;
    }
    expect(answered).toBeGreaterThan(0);
  });

  it('every cell of positions of seeded games is an outcome or a refusal', { timeout: 600_000 }, () => {
    const some = moves.slice(0, tierSize({ smoke: 4, full: 60 }));
    expect(some.length).toBeGreaterThan(0);
    for (const { view, sets } of some) {
      const table = payoffTable(view, [sets, sets], {}, SEED);
      const foe = other(view.side);
      expect(table.samples.length).toBe(2);
      for (const sample of table.samples) {
        expect(sample.cells.length).toBe(table.rows.length);
        for (const cells of sample.cells) {
          expect(cells.length).toBe(sample.columns.length);
          for (const cell of cells) {
            if (cell.refused) expect(typeof cell.reason).toBe('string');
            else {
              expect(cell.looking.length).toBe(view.team.length);
              expect(cell.opposing.length).toBe(view.tracked.sides[foe].team.length);
            }
          }
        }
      }
    }
  });
});
