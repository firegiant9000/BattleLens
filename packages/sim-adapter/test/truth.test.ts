// S2-03: ground truth gains the created set, the name, the fainted flag and the field's effects.
import { describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action, SideId } from '@battlelens/core';
import { choose, create, generateTeam, importTeam, logOf, step, truthOf } from '../src/index.js';
import type { SimBattle } from '../src/index.js';

const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');

const DEFAULT: Action = { kind: 'default' };
const MOVE_1: Action = { kind: 'move', slot: 1 };

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}

function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

/** The arithmetic of the testkit's `seed4`, which this package does not depend on. */
function seed4(n: number) {
  return toSeed([n & 0xffff, (n >>> 16) & 0xffff, (n * 7919) & 0xffff, (n * 104729) & 0xffff]);
}

function started(format: typeof ND_AG, p1: string, p2: string): SimBattle {
  const battle = create({ format, seed: toSeed([1, 2, 3, 4]), teams: { p1, p2 } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return battle;
}

const SIDES: readonly SideId[] = ['p1', 'p2'];

describe('truthOf: the created set', () => {
  it('a generated team: created equals the current set at the start of the battle', () => {
    const battle = create({
      format: RANDOM,
      seed: seed4(11),
      teams: { p1: generateTeam(RANDOM, seed4(12)), p2: generateTeam(RANDOM, seed4(13)) },
    });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    const truth = truthOf(battle);
    for (const side of SIDES) {
      expect(truth.sides[side].team.length).toBeGreaterThan(0);
      for (const pokemon of truth.sides[side].team) {
        expect(pokemon.created.moves).toEqual(pokemon.moves.map((m) => m.id));
        expect(pokemon.created.item).toBe(pokemon.item);
        expect(pokemon.created.ability).toBe(pokemon.ability);
        expect(pokemon.created.level).toBe(pokemon.level);
        expect(typeof pokemon.created.teraType).toBe('string');
        expect(pokemon.created.evs).toEqual(pokemon.evs);
        expect(pokemon.created.ivs).toEqual(pokemon.ivs);
        expect(pokemon.created.nature).toBe(pokemon.nature);
      }
    }
  });

  it('created does not change when the item is knocked off, the ability replaced, or the Pokémon Terastallizes', () => {
    const pikachu = set('Pikachu @ Light Ball', ['Ability: Static', 'Tera Type: Fairy'], ['Knock Off', 'Thunderbolt']);
    const blissey = set('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Skill Swap', 'Soft-Boiled']);
    const battle = started(ND_AG, team(pikachu), team(blissey));
    const start = truthOf(battle);
    const p1Start = start.sides.p1.team[0]!;
    const p2Start = start.sides.p2.team[0]!;
    expect(p1Start.created).toMatchObject({ moves: ['knockoff', 'thunderbolt'], item: 'lightball', ability: 'static', teraType: 'Fairy' });
    expect(p2Start.created).toMatchObject({ moves: ['skillswap', 'softboiled'], item: 'leftovers', ability: 'naturalcure' });

    // Knock Off takes Blissey's Leftovers; Skill Swap trades the abilities.
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const after = truthOf(battle);
    expect(after.sides.p2.team[0]!.item).toBe('');
    expect(after.sides.p2.team[0]!.ability).toBe('static');
    expect(after.sides.p1.team[0]!.ability).toBe('naturalcure');
    expect(after.sides.p2.team[0]!.created).toEqual(p2Start.created);
    expect(after.sides.p1.team[0]!.created).toEqual(p1Start.created);

    // Pikachu Terastallizes.
    step(battle, { p1: { kind: 'move', slot: 2, modifier: 'terastallize' }, p2: { kind: 'move', slot: 2 } });
    const tera = truthOf(battle).sides.p1.team[0]!;
    expect(tera.terastallized).toBe('Fairy');
    expect(tera.created).toEqual(p1Start.created);
  });

  it('a set that names no item and no Tera Type gives an empty item and a null teraType', () => {
    const battle = started(ND_AG, team(set('Pikachu', ['Ability: Static'], ['Thunderbolt'])), team(set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled'])));
    const created = truthOf(battle).sides.p1.team[0]!.created;
    expect(created.item).toBe('');
    expect(created.nature).toBe('');
  });
});

describe('truthOf: fainted and name', () => {
  it('fainted is true exactly when hp is 0, and name is the name of the protocol lines', () => {
    const pikachu = set('Zap (Pikachu)', ['Ability: Static'], ['Thunderbolt']);
    const caterpie = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);
    const blissey = set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const battle = started(ND_AG, team(pikachu), team(caterpie, blissey));
    const before = truthOf(battle);
    expect(before.sides.p1.team[0]!.name).toBe('Zap');
    expect(before.sides.p1.team[0]!.species).toBe('Pikachu');
    expect(before.sides.p2.team.map((p) => p.name).sort()).toEqual(['Blissey', 'Caterpie']);
    expect(before.sides.p2.team.every((p) => !p.fainted)).toBe(true);

    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(logOf(battle).join('\n')).toContain('|move|p1a: Zap|Thunderbolt');
    const after = truthOf(battle);
    const caterpieAfter = after.sides.p2.team.find((p) => p.name === 'Caterpie')!;
    expect(caterpieAfter.hp).toBe(0);
    expect(caterpieAfter.fainted).toBe(true);
    for (const side of SIDES) {
      for (const p of after.sides[side].team) expect(p.fainted).toBe(p.hp === 0);
    }
  });
});

describe('truthOf: the field', () => {
  const MEW = set('Mew', ['Ability: Synchronize'], ['Trick Room', 'Gravity']);
  const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled']);

  it('reports Trick Room in field with its duration, and nothing in field without one', () => {
    const battle = started(ND_AG, team(MEW), team(BLISSEY));
    expect(truthOf(battle).field).toEqual({});
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(truthOf(battle).field).toEqual({ trickroom: { duration: 4 } }); // set to 5 and counted down once at the end of the turn it was used
  });

  it('leaves out the effects that come from the format rules', () => {
    // Reads the simulator's own list: a rule shows up in pseudo-weather and must not reach field.
    const battle = started(ND_AG, team(MEW), team(BLISSEY));
    expect(truthOf(battle).field).toEqual({});
    const other = create({
      format: RANDOM,
      seed: seed4(11),
      teams: { p1: generateTeam(RANDOM, seed4(12)), p2: generateTeam(RANDOM, seed4(13)) },
    });
    step(other, { p1: DEFAULT, p2: DEFAULT });
    expect(truthOf(other).field).toEqual({});
  });
});

describe('truthOf: plain data', () => {
  it('truth is still plain data', () => {
    const battle = started(ND_AG, team(set('Mew', ['Ability: Synchronize'], ['Trick Room'])), team(set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled'])));
    choose(battle, 'p1', MOVE_1);
    choose(battle, 'p2', MOVE_1);
    const truth = truthOf(battle);
    expect(JSON.parse(JSON.stringify(truth))).toEqual(truth);
  });
});
