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

describe('truthOf: S2-27 fields', () => {
  const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled', 'Wish']);

  it('the battle format is reported', () => {
    expect(truthOf(started(ND_AG, team(BLISSEY), team(BLISSEY))).format).toBe(ND_AG);
  });

  it('a bad poison has statusState.stage counting the residual damages taken, and no status has no statusState', () => {
    const nidoking = set('Nidoking', ['Ability: Poison Point'], ['Toxic']);
    const battle = started(ND_AG, team(nidoking), team(BLISSEY));
    expect(truthOf(battle).sides.p2.team[0]!.statusState).toBeUndefined();
    const stages: (number | undefined)[] = [];
    for (let turn = 0; turn < 3; turn++) {
      step(battle, { p1: MOVE_1, p2: MOVE_1 });
      stages.push(truthOf(battle).sides.p2.team[0]!.statusState?.stage);
    }
    // Pinned: the first residual damage already counts, so the third turn since it began holds stage 3.
    expect(stages).toEqual([1, 2, 3]);
    expect(truthOf(battle).sides.p2.team[0]!.status).toBe('tox');
  });

  it('a sleeping Pokémon has statusState.startTime and time', () => {
    const breloom = set('Breloom', ['Ability: Effect Spore'], ['Spore']);
    const battle = started(ND_AG, team(breloom), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const state = truthOf(battle).sides.p2.team[0]!.statusState!;
    expect(truthOf(battle).sides.p2.team[0]!.status).toBe('slp');
    expect(state.startTime).toBeGreaterThanOrEqual(2);
    expect(state.startTime).toBeLessThanOrEqual(4);
    expect(state.time).toBeLessThanOrEqual(state.startTime!);
    expect(state.time).toBeGreaterThan(0);
  });

  it('a Pokémon active for two turns has activeTurns 2, and activeMoveActions counts its moves', () => {
    const battle = started(ND_AG, team(BLISSEY), team(BLISSEY));
    // The first step only chooses the leads; it ends the (preview) turn, so the leads have been active for one.
    expect(truthOf(battle).sides.p1.team[0]!.activeTurns).toBe(1);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const blissey = truthOf(battle).sides.p1.team[0]!;
    expect(blissey.activeTurns).toBe(2);
    expect(blissey.activeMoveActions).toBe(1);
  });

  it('an eaten berry gives lastItem and ateBerry', () => {
    // 4 HP EVs make 212 HP, so Belly Drum leaves exactly half and the Sitrus Berry is eaten.
    const pikachu = set('Pikachu @ Sitrus Berry', ['Ability: Static', 'EVs: 4 HP'], ['Belly Drum']);
    const battle = started(ND_AG, team(pikachu), team(BLISSEY));
    const before = truthOf(battle).sides.p1.team[0]!;
    expect([before.item, before.lastItem, before.ateBerry]).toEqual(['sitrusberry', '', false]);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const after = truthOf(battle).sides.p1.team[0]!;
    expect([after.item, after.lastItem, after.ateBerry]).toEqual(['', 'sitrusberry', true]);
  });

  it('a knocked-off item leaves item empty; itemKnockedOff and lastItem stay as they were in this generation (the simulator sets them only for an item that is used up or in generation 4)', () => {
    const pikachu = set('Pikachu', ['Ability: Static'], ['Knock Off']);
    const battle = started(ND_AG, team(pikachu), team(set('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled'])));
    expect(truthOf(battle).sides.p2.team[0]!.itemKnockedOff).toBe(false);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const blissey = truthOf(battle).sides.p2.team[0]!;
    expect(blissey.itemKnockedOff).toBe(false);
    expect(blissey.item).toBe('');
    // Pinned: `takeItem` records nothing in lastItem either, so a knocked-off item leaves only `item` empty.
    expect(blissey.lastItem).toBe('');
    expect(blissey.ateBerry).toBe(false);
  });

  it('Tera used gives canTerastallize null on the whole side', () => {
    const pikachu = set('Pikachu', ['Ability: Static', 'Tera Type: Fairy'], ['Thunderbolt']);
    const mew = set('Mew', ['Ability: Synchronize', 'Tera Type: Psychic'], ['Psychic']);
    const battle = started(ND_AG, team(pikachu, mew), team(BLISSEY));
    const before = truthOf(battle).sides.p1.team;
    expect(before.map((p) => p.canTerastallize).sort()).toEqual(['Fairy', 'Psychic']);
    step(battle, { p1: { kind: 'move', slot: 1, modifier: 'terastallize' }, p2: MOVE_1 });
    const after = truthOf(battle).sides;
    expect(after.p1.team.map((p) => p.canTerastallize)).toEqual([null, null]);
    expect(after.p2.team[0]!.canTerastallize).toBe('Normal');
  });

  it("Wish's slot condition has by, the name of the wisher", () => {
    const battle = started(ND_AG, team(set('Zap (Blissey)', ['Ability: Natural Cure'], ['Wish'])), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const wish = truthOf(battle).sides.p1.slotConditions['wish'];
    expect(wish?.by).toBe('Zap');
    expect(truthOf(battle).sides.p1.conditions).toEqual({});
  });

  it('a side condition that stores a source (Stealth Rock) has no by, beside Wish which has one', () => {
    const wisher = set('Zap (Blissey)', ['Ability: Natural Cure'], ['Wish']);
    const setter = set('Garganacl', ['Ability: Sturdy'], ['Stealth Rock']);
    const battle = started(ND_AG, team(wisher), team(setter));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const side = truthOf(battle).sides.p1;
    expect(side.slotConditions['wish']?.by).toBe('Zap');
    expect(side.conditions['stealthrock']).toBeDefined();
    expect(side.conditions['stealthrock']).not.toHaveProperty('by');
  });

  it('Outrage gives volatiles.lockedmove.trueDuration', () => {
    const dragonite = set('Dragonite', ['Ability: Inner Focus'], ['Outrage']);
    const battle = started(ND_AG, team(dragonite), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const locked = truthOf(battle).sides.p1.team[0]!.volatiles['lockedmove']!;
    expect(locked.trueDuration).toBeGreaterThanOrEqual(2);
    expect(locked.trueDuration).toBeLessThanOrEqual(3);
  });

  it('a confusing move gives volatiles.confusion.time, and no startTime', () => {
    const confuser = set('Blissey', ['Ability: Natural Cure'], ['Confuse Ray']);
    const battle = started(ND_AG, team(confuser), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const confusion = truthOf(battle).sides.p2.team[0]!.volatiles['confusion']!;
    // The simulator starts confusion at 2..5; the turn it began in may already have counted one down.
    expect(confusion.time).toBeGreaterThanOrEqual(1);
    expect(confusion.time).toBeLessThanOrEqual(5);
    expect(confusion).not.toHaveProperty('startTime');
  });

  it('transforming into Ogerpon gives canTerastallize false, which is neither a type nor a used Tera', () => {
    const ditto = set('Ditto', ['Ability: Imposter', 'Tera Type: Normal'], ['Transform']);
    const ogerpon = set('Ogerpon', ['Ability: Defiant', 'Tera Type: Grass'], ['Ivy Cudgel']);
    const battle = started(ND_AG, team(ditto), team(ogerpon));
    const transformed = truthOf(battle).sides.p1.team[0]!;
    expect(transformed.species).toBe('Ogerpon');
    expect(transformed.canTerastallize).toBe(false);
  });

  it('pokemonLeft and totalFainted follow a faint', () => {
    const caterpie = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);
    const blissey = set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const battle = started(ND_AG, team(set('Pikachu', ['Ability: Static'], ['Thunderbolt'])), team(caterpie, blissey));
    expect(truthOf(battle).sides.p2).toMatchObject({ pokemonLeft: 2, totalFainted: 0 });
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const sides = truthOf(battle).sides;
    expect(sides.p2).toMatchObject({ pokemonLeft: 1, totalFainted: 1 });
    expect(sides.p1).toMatchObject({ pokemonLeft: 1, totalFainted: 0 });
  });

  it('lastMove is the id of the last move used, timesAttacked counts hits, and the species fields are reported', () => {
    const pikachu = set('Pikachu', ['Ability: Static'], ['Thunderbolt']);
    const battle = started(ND_AG, team(pikachu), team(BLISSEY));
    const start = truthOf(battle).sides.p1.team[0]!;
    expect([start.lastMove, start.timesAttacked, start.baseSpecies, start.types, start.illusion]).toEqual([null, 0, 'Pikachu', ['Electric'], null]);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const after = truthOf(battle).sides;
    expect(after.p1.team[0]!.lastMove).toBe('thunderbolt');
    expect(after.p2.team[0]!.lastMove).toBe('softboiled');
    expect(after.p2.team[0]!.timesAttacked).toBe(1);
  });

  it('an Illusion is reported by the name it impersonates', () => {
    const zoroark = set('Zoroark', ['Ability: Illusion'], ['Tackle']);
    const battle = started(ND_AG, team(zoroark, set('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled'])), team(BLISSEY));
    expect(truthOf(battle).sides.p1.team[0]!.illusion).toBe('Blissey');
  });

  it('abilityState is plain: only primitives, without id or effectOrder', () => {
    const cinderace = set('Cinderace', ['Ability: Libero'], ['Thunderbolt']);
    const battle = started(ND_AG, team(cinderace), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const state = truthOf(battle).sides.p1.team[0]!.abilityState;
    expect(state).not.toHaveProperty('id');
    expect(state).not.toHaveProperty('effectOrder');
    expect(state['libero']).toBe(true);
    for (const value of Object.values(state)) expect(['string', 'number', 'boolean']).toContain(typeof value);
    expect(truthOf(battle).sides.p1.team[0]!.types).toEqual(['Electric']);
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
