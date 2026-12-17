import { expect, it } from 'vitest';
import { playerObservation } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { create, generateTeam, leadWith, reseed, step, truthOf } from '@battlelens/sim-adapter';
import { payoffTable, sampleSeed } from '../src/index.js';

it('allows Spore on an incoming Pokémon while its teammate is asleep from Rest', () => {
  const format = toFormatId('gen9randombattle');
  const seed = 5150;
  const team = generateTeam(format, [0, 0, 0, 103]);
  const battle = create({ format, seed: sampleSeed(seed, 0), teams: {
    p1: leadWith(team, 1), // Dondozo
    p2: leadWith(team, 5), // Smeargle
  } });

  step(battle, { p1: { kind: 'move', slot: 3 }, p2: { kind: 'move', slot: 3 } }); // Curse, Population Bomb
  step(battle, { p1: { kind: 'move', slot: 4 }, p2: { kind: 'move', slot: 4 } }); // Rest, Shell Smash
  const { p1, p2 } = truthOf(battle).sides;
  expect(p1.active?.status).toBe('slp');
  const smeargle = p2.team[0]!;
  expect(smeargle.created.moves[0]).toBe('spore');

  const view = createPlayerView({ format, side: 'p1', seed })(playerObservation(battle, format, 'p1', { handed: [] }, null));
  const table = payoffTable(view, [[smeargle.created]], {}, seed);
  const sample = table.samples[0]!;
  const row = table.rows.findIndex((action) => action.kind === 'switch' && action.slot === 3);
  const column = sample.columns.findIndex((action) => action.kind === 'move' && action.slot === 1);

  reseed(battle, sampleSeed(seed, 0));
  step(battle, { p1: { kind: 'switch', slot: 3 }, p2: { kind: 'move', slot: 1 } });
  const real = truthOf(battle).sides.p1.active;
  expect(real).toMatchObject({ name: 'Primarina', status: 'slp' });
  expect(sample.cells[row]?.[column]).toMatchObject({
    refused: false,
    looking: expect.arrayContaining([expect.objectContaining({ name: 'Primarina', status: real?.status })]),
  });
});
