import { expect, it } from 'vitest';
import { playerObservation } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { create, generateTeam, leadWith, reseed, step, truthOf } from '@battlelens/sim-adapter';
import { payoffTable, sampleSeed } from '../src/index.js';

it('lands a lead Ambipom’s Fake Out on turn one', () => {
  const format = toFormatId('gen9randombattle');
  const seed = 5150;
  const battle = create({
    format, seed: sampleSeed(seed, 0),
    teams: {
      p1: leadWith(generateTeam(format, [0, 0, 0, 85]), 3), // Ambipom
      p2: leadWith(generateTeam(format, [0, 0, 0, 29]), 3), // Kingambit
    },
  });
  const view = createPlayerView({ format, side: 'p1', seed })(
    playerObservation(battle, format, 'p1', { handed: [] }, null),
  );
  const target = truthOf(battle).sides.p2.team[0]!;
  expect(view.turn).toBe(1);
  expect(truthOf(battle).sides.p1.active?.activeMoveActions).toBe(0);
  expect(view.activeRequest?.moves[3]?.id).toBe('fakeout');
  expect(target.created.moves[1]).toBe('swordsdance');

  const table = payoffTable(view, [[target.created]], {}, seed);
  const sample = table.samples[0]!;
  const row = table.rows.findIndex((action) => action.kind === 'move' && action.slot === 4 && !action.modifier);
  const column = sample.columns.findIndex((action) => action.kind === 'move' && action.slot === 2);

  reseed(battle, sampleSeed(seed, 0));
  step(battle, { p1: { kind: 'move', slot: 4 }, p2: { kind: 'move', slot: 2 } });
  const realHp = truthOf(battle).sides.p2.team[0]!.hp;
  expect(realHp).toBeLessThan(target.hp);
  expect(sample.cells[row]?.[column]).toMatchObject({ refused: false, opposing: [{ name: 'Kingambit', hp: realHp }] });
});
