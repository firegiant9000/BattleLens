import { expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import { describeTruth } from '@battlelens/testkit';
import { create, generateTeam, rebuild, reseed, step, truthOf } from '../src/index.js';

it('keeps a revived ally’s faint in Supreme Overlord’s count on switch-in', () => {
  const format = toFormatId('gen9randombattle');
  const seed = [0, 1, 2, 3] as const;
  const real = create({ format, seed, teams: {
    p1: generateTeam(format, [0, 0, 0, 1324]), // Iron Jugulis, Pawmot, Kingambit
    p2: generateTeam(format, [0, 0, 0, 85]), // Staraptor, Crawdaunt
  } });

  const doubleEdge = { kind: 'move', slot: 2 } as const;
  step(real, { p1: { kind: 'move', slot: 2 }, p2: doubleEdge });
  if (!truthOf(real).sides.p1.team[0]!.fainted) step(real, { p1: { kind: 'move', slot: 2 }, p2: doubleEdge });
  expect(truthOf(real).sides.p1.team[0]).toMatchObject({ name: 'Iron Jugulis', fainted: true });
  step(real, { p1: { kind: 'switch', slot: 2 } });
  step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'switch', slot: 2 } }); // Revival Blessing, Crawdaunt
  step(real, { p1: { kind: 'switch', slot: 2 } }); // Revive Iron Jugulis
  expect(truthOf(real).sides.p1).toMatchObject({ pokemonLeft: 6, totalFainted: 1 });

  const rebuilt = rebuild(describeTruth(real, 'p1', seed));
  const choices = { p1: { kind: 'switch', slot: 3 }, p2: { kind: 'move', slot: 2 } } as const;
  step(real, choices);
  step(rebuilt, choices);
  const kingambit = truthOf(real).sides.p1.active;
  expect(kingambit).toMatchObject({ name: 'Kingambit', abilityState: { fallen: 1 } });

  const attack = { p1: { kind: 'move', slot: 3 }, p2: { kind: 'move', slot: 2 } } as const; // Iron Head, Dragon Dance
  reseed(real, seed);
  reseed(rebuilt, seed);
  step(real, attack);
  step(rebuilt, attack);
  expect(truthOf(rebuilt).sides.p2.active?.hp).toBe(truthOf(real).sides.p2.active?.hp);
});
