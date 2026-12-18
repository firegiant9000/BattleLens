import { expect, it } from 'vitest';
import { playerObservation } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { create, generateTeam, leadWith, reseed, step, truthOf } from '@battlelens/sim-adapter';
import { payoffTable, sampleSeed } from '../src/index.js';

it('retains the opposing Terapagos’s Stellar maximum HP on the turn after Terastallizing', () => {
  const format = toFormatId('gen9randombattle');
  const seed = 5150;
  const battle = create({
    format, seed: sampleSeed(seed, 0),
    teams: {
      p1: leadWith(generateTeam(format, [0, 0, 0, 29]), 3), // Kingambit
      p2: leadWith(generateTeam(format, [0, 0, 0, 127]), 1), // Terapagos
    },
  });
  const handed: string[] = [];
  const buildView = createPlayerView({ format, side: 'p1', seed });
  buildView(playerObservation(battle, format, 'p1', { handed }, null));
  const before = truthOf(battle).sides.p2.team[0]!;
  expect(before.created.moves[2]).toBe('calmmind');
  step(battle, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 3, modifier: 'terastallize' } });
  const after = truthOf(battle).sides.p2.team[0]!;
  expect(after.species).toBe('Terapagos-Stellar');
  expect(after.maxHp).toBeGreaterThan(before.maxHp);

  const view = buildView(playerObservation(battle, format, 'p1', { handed }, null));
  const table = payoffTable(view, [[after.created]], {}, seed);
  const sample = table.samples[0]!;
  const row = table.rows.findIndex((action) => action.kind === 'move' && action.slot === 1 && !action.modifier);
  const column = sample.columns.findIndex((action) => action.kind === 'move' && action.slot === 3);

  reseed(battle, sampleSeed(seed, 0));
  step(battle, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 3 } });
  const real = truthOf(battle).sides.p2.team[0]!;
  expect(real.hp).toBeLessThan(real.maxHp);
  expect(sample.cells[row]?.[column]).toMatchObject({ refused: false, opposing: [{ name: 'Terapagos', hp: real.hp, maxHp: real.maxHp }] });
});
