import { describe, expect, it } from 'vitest';
import { calculate, Field, Generations, Move, Pokemon } from '@smogon/calc';
import { damageRolls } from '../src/index.js';
import type { CalcField, CalcPokemon, CalcSide, DamageQuery } from '../src/index.js';

const gen = Generations.get(9);
const ZERO = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const MAX_IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const NO_BOOSTS = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const NO_FIELD: CalcField = { weather: null, terrain: null };

function fullHp(species: string): number {
  return new Pokemon(gen, species, { level: 100, evs: ZERO, ivs: MAX_IV, nature: 'Serious' }).rawStats.hp;
}

function pokemon(species: string, overrides: Partial<CalcPokemon> = {}): CalcPokemon {
  return {
    species,
    level: 100,
    item: '',
    ability: 'Pressure',
    nature: '',
    evs: ZERO,
    ivs: MAX_IV,
    boosts: NO_BOOSTS,
    status: '',
    hp: fullHp(species),
    terastallized: null,
    gender: '',
    volatiles: {},
    ...overrides,
  };
}
const side = (active: CalcPokemon, conditions: CalcSide['conditions'] = {}): CalcSide => ({ active, conditions });

function rollsOf(q: DamageQuery): number[] {
  const r = damageRolls(q);
  if (r.kind !== 'single') throw new Error('expected a single roll set');
  return [...r.rolls];
}
const sum = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);

/** A direct calculator call with the same neutral inputs as pokemon(). */
function direct(
  attacker: string,
  defender: string,
  move: string,
  field?: Field,
  a: Record<string, unknown> = {},
  d: Record<string, unknown> = {},
): number[] {
  const base = { level: 100, nature: 'Serious', evs: ZERO, ivs: MAX_IV, ability: 'Pressure' };
  const result = calculate(
    gen,
    new Pokemon(gen, attacker, { ...base, ...a } as never),
    new Pokemon(gen, defender, { ...base, ...d } as never),
    new Move(gen, move),
    field,
  );
  return [result.damage as number | number[]].flat();
}

describe('weather mapping', () => {
  // [simulator id, calculator weather, attacker, defender, move, calculator weather that must give different rolls]
  const cases: [string, string, string, string, string, string | null][] = [
    ['sunnyday', 'Sun', 'Garchomp', 'Tyranitar', 'Flamethrower', null],
    ['raindance', 'Rain', 'Garchomp', 'Heatran', 'Surf', null],
    ['sandstorm', 'Sand', 'Garchomp', 'Tyranitar', 'Energy Ball', null],
    ['snowscape', 'Snow', 'Garchomp', 'Glalie', 'Earthquake', 'Hail'],
    ['desolateland', 'Harsh Sunshine','Garchomp', 'Tyranitar', 'Surf', 'Sun'],
    ['primordialsea', 'Heavy Rain', 'Garchomp', 'Tyranitar', 'Flamethrower', 'Rain'],
    ['deltastream', 'Strong Winds', 'Garchomp', 'Dragonite', 'Rock Slide', null],
  ];
  for (const [id, name, atk, def, move, other] of cases) {
    it(`maps ${id} to the calculator's ${name}`, () => {
      const got = rollsOf({
        attacker: side(pokemon(atk)),
        defender: side(pokemon(def)),
        field: { weather: { id }, terrain: null },
        move,
      });
      const none = rollsOf({ attacker: side(pokemon(atk)), defender: side(pokemon(def)), field: NO_FIELD, move });
      expect(got).toEqual(direct(atk, def, move, new Field({ gameType: 'Singles', weather: name as never })));
      expect(got).not.toEqual(none);
      if (other !== null) {
        expect(got).not.toEqual(direct(atk, def, move, new Field({ gameType: 'Singles', weather: other as never })));
      }
    });
  }

  it('maps desolateland and primordialsea to rolls of 0 for the nullified move', () => {
    const q = (weather: string, move: string): number[] =>
      rollsOf({ attacker: side(pokemon('Garchomp')), defender: side(pokemon('Tyranitar')), field: { weather: { id: weather }, terrain: null }, move });
    expect(q('desolateland', 'Surf')).toEqual([0]);
    expect(q('primordialsea', 'Flamethrower')).toEqual([0]);
  });

  it('maps hail with no Ice Defense boost, unlike snowscape', () => {
    const q = (weather: string): number[] =>
      rollsOf({ attacker: side(pokemon('Garchomp')), defender: side(pokemon('Glalie')), field: { weather: { id: weather }, terrain: null }, move: 'Earthquake' });
    const hail = q('hail');
    const snow = q('snowscape');
    expect(hail).toEqual(direct('Garchomp', 'Glalie', 'Earthquake', new Field({ gameType: 'Singles', weather: 'Hail' })));
    expect(snow).toEqual(direct('Garchomp', 'Glalie', 'Earthquake', new Field({ gameType: 'Singles', weather: 'Snow' })));
    expect(hail).not.toEqual(snow);
  });
});

describe('terrain mapping', () => {
  const cases: [string, string, string, string, string][] = [
    ['electricterrain', 'Electric', 'Raichu', 'Heatran', 'Thunderbolt'],
    ['grassyterrain', 'Grassy', 'Garchomp', 'Heatran', 'Earthquake'],
    ['mistyterrain', 'Misty', 'Garchomp', 'Heatran', 'Draco Meteor'],
    ['psychicterrain', 'Psychic', 'Alakazam', 'Heatran', 'Psychic'],
  ];
  for (const [id, name, atk, def, move] of cases) {
    it(`maps ${id} to the calculator's ${name} terrain`, () => {
      const got = rollsOf({
        attacker: side(pokemon(atk)),
        defender: side(pokemon(def)),
        field: { weather: null, terrain: { id } },
        move,
      });
      const none = rollsOf({ attacker: side(pokemon(atk)), defender: side(pokemon(def)), field: NO_FIELD, move });
      expect(got).toEqual(direct(atk, def, move, new Field({ gameType: 'Singles', terrain: name as never })));
      expect(got).not.toEqual(none);
    });
  }
});

describe('defender screens', () => {
  const plain = rollsOf({ attacker: side(pokemon('Alakazam')), defender: side(pokemon('Heatran')), field: NO_FIELD, move: 'Psychic' });
  for (const [id, key] of [
    ['lightscreen', 'isLightScreen'],
    ['auroraveil', 'isAuroraVeil'],
  ] as const) {
    it(`${id} on the defender side lowers special damage, equal to the direct result`, () => {
      const got = rollsOf({
        attacker: side(pokemon('Alakazam')),
        defender: side(pokemon('Heatran'), { [id]: {} }),
        field: NO_FIELD,
        move: 'Psychic',
      });
      const expected = direct('Alakazam', 'Heatran', 'Psychic', new Field({ gameType: 'Singles', defenderSide: { [key]: true } as never }));
      expect(got).toEqual(expected);
      expect(sum(got)).toBeLessThan(sum(plain));
    });
  }

  it('lowers physical damage for auroraveil but not for lightscreen', () => {
    const q = (id: string): number[] =>
      rollsOf({ attacker: side(pokemon('Garchomp')), defender: side(pokemon('Heatran'), { [id]: {} }), field: NO_FIELD, move: 'Earthquake' });
    const plainPhys = rollsOf({ attacker: side(pokemon('Garchomp')), defender: side(pokemon('Heatran')), field: NO_FIELD, move: 'Earthquake' });
    const veil = q('auroraveil');
    expect(veil).toEqual(direct('Garchomp', 'Heatran', 'Earthquake', new Field({ gameType: 'Singles', defenderSide: { isAuroraVeil: true } as never })));
    expect(sum(veil)).toBeLessThan(sum(plainPhys));
    expect(q('lightscreen')).toEqual(plainPhys);
  });

  it('leaves damage unchanged for a screen on the attacker side', () => {
    for (const id of ['lightscreen', 'auroraveil']) {
      const got = rollsOf({ attacker: side(pokemon('Alakazam'), { [id]: {} }), defender: side(pokemon('Heatran')), field: NO_FIELD, move: 'Psychic' });
      expect(got).toEqual(plain);
    }
  });
});

describe('ability toggle volatiles', () => {
  // Slow Start halves the attack of a Regigigas; Unburden doubles speed, which lowers Gyro Ball.
  const cases: [string, string, string, string, string][] = [
    ['slowstart', 'Slow Start', 'Regigigas', 'Heatran', 'Return'],
    ['unburden', 'Unburden', 'Hawlucha', 'Heatran', 'Gyro Ball'],
  ];
  for (const [id, ability, atk, def, move] of cases) {
    it(`${id} turns the ability on, and it is off without the volatile`, () => {
      const defender = side(pokemon(def));
      const off = rollsOf({ attacker: side(pokemon(atk, { ability })), defender, field: NO_FIELD, move });
      const on = rollsOf({ attacker: side(pokemon(atk, { ability, volatiles: { [id]: {} } })), defender, field: NO_FIELD, move });
      expect(off).toEqual(direct(atk, def, move, undefined, { ability, abilityOn: false }));
      expect(on).toEqual(direct(atk, def, move, undefined, { ability, abilityOn: true }));
      expect(on).not.toEqual(off);
    });
  }
});
