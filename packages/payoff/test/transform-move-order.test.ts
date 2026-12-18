import { expect, it } from 'vitest';
import { playerObservation } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { create, generateTeam, leadWith, reseed, step, truthOf } from '@battlelens/sim-adapter';
import { payoffTable, sampleSeed } from '../src/index.js';

it('evaluates a transformed Ditto row using the move in its real request slot', () => {
  const format = toFormatId('gen9randombattle');
  const seed = 5150;
  const battle = create({
    format,
    seed: sampleSeed(seed, 0),
    teams: {
      p1: leadWith(generateTeam(format, [0, 0, 0, 76]), 2), // Ditto
      p2: leadWith(generateTeam(format, [0, 0, 0, 29]), 3), // Kingambit
    },
  });
  const view = createPlayerView({ format, side: 'p1', seed })(
    playerObservation(battle, format, 'p1', { handed: [] }, null),
  );
  const target = truthOf(battle).sides.p2.team[0]!;
  // The committed set table canonicalizes move order, independently of the request.
  const set = { ...target.created, moves: [...target.created.moves].sort() };
  const table = payoffTable(view, [[set]], {}, seed);
  const sample = table.samples[0]!;
  expect(view.activeRequest?.moves[2]?.id).toBe('kowtowcleave');
  expect(set.moves[3]).toBe('swordsdance');
  const row = table.rows.findIndex((action) => action.kind === 'move' && action.slot === 3 && !action.modifier);
  const column = sample.columns.findIndex((action) => action.kind === 'move' && action.slot === 4);

  expect(target.created.moves[1]).toBe('swordsdance');
  reseed(battle, sampleSeed(seed, 0));
  step(battle, { p1: { kind: 'move', slot: 3 }, p2: { kind: 'move', slot: 2 } });
  const realHp = truthOf(battle).sides.p2.team[0]!.hp;
  expect(realHp).toBeLessThan(target.hp);
  const result = sample.cells[row]?.[column];
  // With the generated slot order, the same cell agrees with the real turn.
  const original = payoffTable(view, [[target.created]], {}, seed).samples[0]!;
  expect(original.cells[row]?.[1]).toMatchObject({ refused: false, opposing: [{ name: 'Kingambit', hp: realHp }] });
  expect(result).toMatchObject({ refused: false, opposing: [{ name: 'Kingambit', hp: realHp }] });
});
