import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculate, Field, Generations, Move, Pokemon } from '@smogon/calc';
import { AdapterError } from '@battlelens/core';
import { calcSpeciesName, damageRolls, maxHpOf, moveCategory, normaliseDamage, supportsSpecies } from '../src/index.js';
import type { CalcField, CalcPokemon, CalcSide, DamageQuery } from '../src/index.js';

const gen = Generations.get(9);
const ZERO = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const MAX_IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const NO_BOOSTS = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const NO_FIELD: CalcField = { weather: null, terrain: null };

/** The calculator's full HP for a species with the fixture's EVs and IVs. */
function fullHp(species: string, level = 100): number {
  return new Pokemon(gen, species, { level, evs: ZERO, ivs: MAX_IV, nature: 'Serious' }).rawStats.hp;
}

/** Full HP, or 1 for a simulator name the calculator lacks (those tests fail before HP matters). */
function fullHpOrOne(species: string, level: number): number {
  const name = calcSpeciesName(species);
  return name === null ? 1 : fullHp(name, level);
}

function pokemon(overrides: Partial<CalcPokemon> = {}): CalcPokemon {
  const species = overrides.species ?? 'Garchomp';
  const level = overrides.level ?? 100;
  return {
    species,
    level,
    item: '',
    ability: 'Pressure',
    nature: '',
    evs: ZERO,
    ivs: MAX_IV,
    boosts: NO_BOOSTS,
    status: '',
    hp: fullHpOrOne(species, level),
    terastallized: null,
    gender: '',
    volatiles: {},
    ...overrides,
  };
}
const side = (active: CalcPokemon, conditions: CalcSide['conditions'] = {}): CalcSide => ({ active, conditions });
function query(overrides: Partial<DamageQuery> & { move: string }): DamageQuery {
  return {
    attacker: side(pokemon()),
    defender: side(pokemon({ species: 'Heatran', ability: 'Flash Fire' })),
    field: NO_FIELD,
    ...overrides,
  };
}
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
  a: Record<string, unknown> = {},
  d: Record<string, unknown> = {},
  moveOpts: Record<string, unknown> = {},
  field?: Field,
): number[] {
  const base = { level: 100, nature: 'Serious', evs: ZERO, ivs: MAX_IV };
  const result = calculate(
    gen,
    new Pokemon(gen, attacker, { ...base, ability: 'Pressure', ...a } as never),
    new Pokemon(gen, defender, { ...base, ability: 'Pressure', ...d } as never),
    new Move(gen, move, moveOpts as never),
    field,
  );
  return result.damage as number[];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('plain hits', () => {
  it('returns sixteen rolls equal to a direct calculation, by name or by id', () => {
    const named = rollsOf(query({ move: 'Earthquake', attacker: side(pokemon({ item: 'Choice Band', ability: 'Rough Skin' })) }));
    const ided = rollsOf(query({ move: 'earthquake', attacker: side(pokemon({ item: 'choiceband', ability: 'roughskin' })) }));
    const expected = direct('Garchomp', 'Heatran', 'Earthquake', { item: 'Choice Band', ability: 'Rough Skin' }, { ability: 'Flash Fire' });
    expect(named).toHaveLength(16);
    expect(named).toEqual(expected);
    expect(ided).toEqual(named);
  });

  it('gives higher rolls for a critical hit, equal to the direct critical rolls', () => {
    const plain = rollsOf(query({ move: 'earthquake' }));
    const crit = rollsOf(query({ move: 'earthquake', critical: true }));
    expect(crit).toEqual(direct('Garchomp', 'Heatran', 'Earthquake', {}, { ability: 'Flash Fire' }, { isCrit: true }));
    expect(sum(crit)).toBeGreaterThan(sum(plain));
  });

  it('gives fixed damage equal to the level for Seismic Toss', () => {
    const r = damageRolls(query({ move: 'seismictoss', attacker: side(pokemon({ level: 50 })) }));
    expect(r).toEqual({ kind: 'single', rolls: [50] });
  });

  it('returns one roll set per hit for a multi-hit move', () => {
    const r = damageRolls(query({ move: 'doublekick' }));
    expect(r.kind).toBe('multi');
    if (r.kind === 'multi') {
      expect(r.hits.length).toBeGreaterThan(1);
      expect(r.hits[0]).toHaveLength(16);
    }
  });

  it('normalises each damage shape', () => {
    expect(normaliseDamage(7)).toEqual({ kind: 'single', rolls: [7] });
    expect(normaliseDamage([1, 2])).toEqual({ kind: 'single', rolls: [1, 2] });
    expect(normaliseDamage([[1, 2], [3, 4]])).toEqual({ kind: 'multi', hits: [[1, 2], [3, 4]] });
  });
});

describe('simulator corrections', () => {
  it('Download: corrected mode swaps the ability for Illuminate so the boost already in boosts is not applied again', () => {
    const boosts = { ...NO_BOOSTS, atk: 1, spa: 1 };
    const attacker = side(pokemon({ species: 'Porygon2', ability: 'Download', boosts }));
    const defender = side(pokemon({ species: 'Heatran', ability: 'Flash Fire' }));
    const corrected = rollsOf(query({ move: 'triattack', attacker, defender }));
    const naive = rollsOf(query({ move: 'triattack', attacker, defender, mode: 'naive' }));
    const asIlluminate = direct('Porygon2', 'Heatran', 'Tri Attack', { ability: 'Illuminate', boosts }, { ability: 'Flash Fire' });
    const asDownload = direct('Porygon2', 'Heatran', 'Tri Attack', { ability: 'Download', boosts }, { ability: 'Flash Fire' });
    expect(corrected).toEqual(asIlluminate);
    expect(corrected).not.toEqual(asDownload);
    expect(sum(naive)).toBeGreaterThan(sum(corrected));
  });

  it('Intimidate: naive mode applies it a second time, corrected mode does not', () => {
    const attacker = side(pokemon({ boosts: { ...NO_BOOSTS, atk: -1 } }));
    const defender = side(pokemon({ species: 'Heatran', ability: 'intimidate' }));
    const corrected = rollsOf(query({ move: 'earthquake', attacker, defender }));
    const naive = rollsOf(query({ move: 'earthquake', attacker, defender, mode: 'naive' }));
    const expected = direct('Garchomp', 'Heatran', 'Earthquake', { boosts: { atk: -1 } }, { ability: 'Illuminate' });
    expect(corrected).toEqual(expected);
    expect(sum(naive)).toBeLessThan(sum(corrected));
  });

  it('applies a consumed Booster Energy through the volatile', () => {
    const attacker = side(pokemon({ species: 'Great Tusk', ability: 'protosynthesis', volatiles: { protosynthesis: { bestStat: 'atk' } } }));
    const corrected = rollsOf(query({ move: 'earthquake', attacker }));
    const naive = rollsOf(query({ move: 'earthquake', attacker, mode: 'naive' }));
    expect(sum(corrected)).toBeGreaterThan(sum(naive));
  });

  it('boosts a Fire move through Flash Fire only when the volatile is present, or in naive mode', () => {
    const attackerFlash = (volatiles: CalcPokemon['volatiles']) => side(pokemon({ species: 'Arcanine', ability: 'Flash Fire', volatiles }));
    const target = side(pokemon({ species: 'Ferrothorn', ability: 'Iron Barbs' }));
    const off = rollsOf(query({ move: 'flamethrower', attacker: attackerFlash({}), defender: target }));
    const on = rollsOf(query({ move: 'flamethrower', attacker: attackerFlash({ flashfire: {} }), defender: target }));
    const naiveOn = rollsOf(query({ move: 'flamethrower', attacker: attackerFlash({}), defender: target, mode: 'naive' }));
    expect(sum(on)).toBeGreaterThan(sum(off));
    expect(naiveOn).toEqual(on);
  });
});

describe('a transformed Pokémon', () => {
  /** The stats the calculator itself gives a species at a level with the fixture's EVs and IVs. */
  function statsOf(species: string, level: number): { maxHp: number; stats: NonNullable<CalcPokemon['stats']> } {
    const { hp, atk, def, spa, spd, spe } = new Pokemon(gen, species, { level, evs: ZERO, ivs: MAX_IV, nature: 'Serious' }).rawStats;
    return { maxHp: hp, stats: { atk, def, spa, spd, spe } };
  }
  // A level 50 Ditto that has become a level 100 Garchomp: Garchomp's stats, Ditto's own level and HP.
  const dittoHp = fullHp('Ditto', 50);
  const asGarchomp = pokemon({
    level: 50,
    hp: dittoHp,
    transformed: true,
    maxHp: dittoHp,
    stats: statsOf('Garchomp', 100).stats,
  });

  it('given the stats the calculator would compute anyway, changes nothing', () => {
    const plain = rollsOf(query({ move: 'earthquake' }));
    const same = rollsOf(query({ move: 'earthquake', attacker: side(pokemon({ transformed: true, ...statsOf('Garchomp', 100) })) }));
    expect(same).toEqual(plain);
    const defended = rollsOf(query({ move: 'earthquake', defender: side(pokemon({ species: 'Heatran', ability: 'Flash Fire', transformed: true, ...statsOf('Heatran', 100) })) }));
    expect(defended).toEqual(plain);
  });

  it('attacks with the copied stats at its own level', () => {
    const corrected = rollsOf(query({ move: 'earthquake', attacker: side(asGarchomp) }));
    const naive = rollsOf(query({ move: 'earthquake', attacker: side(asGarchomp), mode: 'naive' }));
    const level100 = rollsOf(query({ move: 'earthquake' }));
    // Naive mode is a level 50 Garchomp with a level 50 Garchomp's Attack.
    expect(naive).toEqual(direct('Garchomp', 'Heatran', 'Earthquake', { level: 50 }, { ability: 'Flash Fire' }));
    expect(Math.min(...corrected)).toBeGreaterThan(Math.max(...naive));
    // The level still counts in the damage formula, so it stays below a real level 100 Garchomp.
    expect(Math.max(...corrected)).toBeLessThan(Math.min(...level100));
  });

  it('defends with the copied stats', () => {
    const corrected = rollsOf(query({ move: 'earthquake', defender: side(asGarchomp) }));
    const naive = rollsOf(query({ move: 'earthquake', defender: side(asGarchomp), mode: 'naive' }));
    expect(corrected).toEqual(direct('Garchomp', 'Garchomp', 'Earthquake'));
    expect(Math.max(...corrected)).toBeLessThan(Math.min(...naive));
  });

  // Seven levels times 697 stat values. The timeout leaves room for a loaded machine; nothing is asserted about time.
  it('reaches every stat value exactly at every level tried, or throws', { timeout: 30_000 }, () => {
    for (const level of [1, 2, 37, 50, 87, 99, 100]) {
      // From 4, the lowest a stat can be: 5 with a hindering nature.
      for (let value = 4; value <= 700; value++) {
        const maxHp = level + 10 + (value - 4);
        const stats = { atk: value, def: value + 1, spa: value + 2, spd: value + 3, spe: value + 4 };
        const attacker = pokemon({ level, hp: maxHp, transformed: true, maxHp, stats });
        // buildPokemon compares the calculator's stats with these and throws on any difference.
        expect(() => damageRolls(query({ move: 'earthquake', attacker: side(attacker) }))).not.toThrow();
      }
    }
  });

  it.each([
    ['no stats', { maxHp: dittoHp }],
    ['no maximum HP', { stats: statsOf('Garchomp', 100).stats }],
    ['a stat of 0', { maxHp: dittoHp, stats: { ...statsOf('Garchomp', 100).stats, spe: 0 } }],
    ['a fractional stat', { maxHp: dittoHp, stats: { ...statsOf('Garchomp', 100).stats, atk: 100.5 } }],
  ])('throws for a transformed Pokémon with %s', (_what, fields) => {
    const { maxHp: _maxHp, stats: _stats, ...rest } = asGarchomp;
    const attacker: CalcPokemon = { ...rest, ...fields };
    let thrown: unknown;
    try {
      damageRolls(query({ move: 'earthquake', attacker: side(attacker) }));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AdapterError);
    expect((thrown as AdapterError).reason).toBe('calculator-exception');
  });
});

describe('a Pokémon described by its stats', () => {
  const statsOf = (species: string, level: number): { maxHp: number; stats: NonNullable<CalcPokemon['stats']> } => {
    const { hp, atk, def, spa, spd, spe } = new Pokemon(gen, species, { level, evs: ZERO, ivs: MAX_IV, nature: 'Serious' }).rawStats;
    return { maxHp: hp, stats: { atk, def, spa, spd, spe } };
  };
  // A spread that is not the fixture's, so the stats differ from what the fixture gives.
  const spread = { evs: { ...ZERO, atk: 252, hp: 4 }, ivs: { ...MAX_IV, spe: 0 }, nature: 'Adamant' };
  const given = (p: CalcPokemon): CalcPokemon => {
    const built = new Pokemon(gen, p.species, { level: p.level, evs: p.evs, ivs: p.ivs, nature: p.nature || 'Serious' }).rawStats;
    return {
      ...p,
      hp: built.hp,
      statsGiven: true,
      maxHp: built.hp,
      stats: { atk: built.atk, def: built.def, spa: built.spa, spd: built.spd, spe: built.spe },
      evs: ZERO,
      ivs: ZERO,
      nature: '',
    };
  };

  it.each(['corrected', 'naive'] as const)('gives the rolls of the same Pokémon described by its spread (%s)', (mode) => {
    const attacker = pokemon({ ...spread, hp: new Pokemon(gen, 'Garchomp', { level: 100, ...spread }).rawStats.hp });
    const defender = pokemon({ species: 'Heatran', ability: 'Flash Fire', evs: { ...ZERO, hp: 252, def: 100 }, nature: 'Bold' });
    const defenderHp = new Pokemon(gen, 'Heatran', { level: 100, evs: defender.evs, ivs: defender.ivs, nature: 'Bold' }).rawStats.hp;
    const defenderFull = { ...defender, hp: defenderHp };
    for (const move of ['earthquake', 'Outrage', 'Stone Edge', 'swordsdance']) {
      const plain = damageRolls(query({ move, mode, attacker: side(attacker), defender: side(defenderFull) }));
      const described = damageRolls(query({ move, mode, attacker: side(given(attacker)), defender: side(given(defenderFull)) }));
      expect(described).toEqual(plain);
    }
  });

  it('does not read evs, ivs or nature', () => {
    const base = given(pokemon());
    const other = { ...base, evs: { ...ZERO, atk: 252 }, ivs: MAX_IV, nature: 'Adamant' };
    expect(rollsOf(query({ move: 'earthquake', attacker: side(other) }))).toEqual(rollsOf(query({ move: 'earthquake', attacker: side(base) })));
  });

  it.each([
    ['no maximum HP', { stats: statsOf('Garchomp', 100).stats }],
    ['no stats', { maxHp: fullHp('Garchomp') }],
  ])('statsGiven with %s throws calculator-exception', (_what, fields) => {
    const { maxHp: _maxHp, stats: _stats, ...rest } = pokemon();
    const attacker: CalcPokemon = { ...rest, statsGiven: true, ...fields };
    for (const mode of ['corrected', 'naive'] as const) {
      let thrown: unknown;
      try {
        damageRolls(query({ move: 'earthquake', mode, attacker: side(attacker) }));
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AdapterError);
      expect((thrown as AdapterError).reason).toBe('calculator-exception');
    }
  });
});

describe('moveCategory', () => {
  it.each([
    ['thunderbolt', 'Special'],
    ['Earthquake', 'Physical'],
    ['toxic', 'Status'],
  ])('moveCategory(%s) is %s', (move, category) => {
    expect(moveCategory(move)).toBe(category);
  });

  it('of a move the calculator does not know throws calculator-exception', () => {
    let thrown: unknown;
    try {
      moveCategory('notamove');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AdapterError);
    expect((thrown as AdapterError).reason).toBe('calculator-exception');
  });
});

describe('maxHpOf', () => {
  it('is the calculator\'s maximum HP, and 1 for Shedinja', () => {
    expect(maxHpOf({ species: 'Garchomp', level: 100, evs: ZERO, ivs: MAX_IV })).toBe(fullHp('Garchomp'));
    expect(maxHpOf({ species: 'Garchomp', level: 50, evs: { ...ZERO, hp: 252 }, ivs: MAX_IV })).toBe(
      new Pokemon(gen, 'Garchomp', { level: 50, evs: { ...ZERO, hp: 252 }, ivs: MAX_IV, nature: 'Serious' }).rawStats.hp,
    );
    expect(maxHpOf({ species: 'Shedinja', level: 100, evs: ZERO, ivs: MAX_IV })).toBe(1);
  });

  it('of a species the calculator cannot build throws unsupported-species', () => {
    let thrown: unknown;
    try {
      maxHpOf({ species: 'Notamon', level: 100, evs: ZERO, ivs: MAX_IV });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AdapterError);
    expect((thrown as AdapterError).reason).toBe('unsupported-species');
  });
});

describe('field and tera mapping', () => {
  it('maps sun to a stronger Fire move', () => {
    const defender = side(pokemon({ species: 'Ferrothorn', ability: 'Iron Barbs' }));
    const plain = rollsOf(query({ move: 'flamethrower', defender }));
    const sun = rollsOf(query({ move: 'flamethrower', defender, field: { weather: { id: 'sunnyday' }, terrain: null } }));
    expect(sum(sun)).toBeGreaterThan(sum(plain));
  });

  it('maps Reflect on the defender side to weaker physical damage', () => {
    const plain = rollsOf(query({ move: 'earthquake' }));
    const screened = rollsOf(query({ move: 'earthquake', defender: side(pokemon({ species: 'Heatran', ability: 'Flash Fire' }), { reflect: {} }) }));
    expect(sum(screened)).toBeLessThan(sum(plain));
  });

  it('maps Electric Terrain to a stronger Electric move for a grounded attacker', () => {
    const attacker = side(pokemon({ species: 'Raichu' }));
    const plain = rollsOf(query({ move: 'thunderbolt', attacker }));
    const terrain = rollsOf(query({ move: 'thunderbolt', attacker, field: { weather: null, terrain: { id: 'electricterrain' } } }));
    expect(sum(terrain)).toBeGreaterThan(sum(plain));
  });

  it('passes the Tera type through', () => {
    const attacker = side(pokemon({ terastallized: 'Fire' }));
    const defender = side(pokemon({ species: 'Ferrothorn', ability: 'Iron Barbs' }));
    const rolls = rollsOf(query({ move: 'flamethrower', attacker, defender }));
    expect(rolls).toEqual(direct('Garchomp', 'Ferrothorn', 'Flamethrower', { teraType: 'Fire' }, { ability: 'Iron Barbs' }));
    expect(sum(rolls)).toBeGreaterThan(sum(rollsOf(query({ move: 'flamethrower', defender }))));
  });
});

describe('failures are thrown, never substituted', () => {
  function reasonOf(q: DamageQuery): AdapterError {
    let thrown: unknown;
    let returned: unknown;
    try {
      returned = damageRolls(q);
    } catch (error) {
      thrown = error;
    }
    expect(returned).toBeUndefined();
    expect(thrown).toBeInstanceOf(AdapterError);
    return thrown as AdapterError;
  }

  it('rejects a species the calculator lacks, as attacker and as defender', () => {
    expect(gen.species.get('furfroudandy' as never)).toBeUndefined();
    const asAttacker = reasonOf(query({ move: 'earthquake', attacker: side(pokemon({ species: 'Furfrou-Dandy' })) }));
    const asDefender = reasonOf(query({ move: 'earthquake', defender: side(pokemon({ species: 'Furfrou-Dandy' })) }));
    for (const e of [asAttacker, asDefender]) {
      expect(e.reason).toBe('unsupported-species');
      expect(e.message).toContain('Furfrou-Dandy');
    }
  });

  const bad = (reason: string, q: DamageQuery, text: string): void => {
    const e = reasonOf(q);
    expect(e.reason).toBe(reason);
    expect(e.message).toContain(text);
  };
  const withAttacker = (overrides: Partial<CalcPokemon>, conditions: CalcSide['conditions'] = {}): DamageQuery =>
    query({ move: 'earthquake', attacker: side(pokemon(overrides), conditions) });

  it.each(['hp', 'Atk'])('rejects the bestStat "%s"', (stat) => {
    const volatiles = { protosynthesis: { bestStat: stat } };
    bad('calculator-exception', withAttacker({ species: 'Great Tusk', ability: 'protosynthesis', volatiles }), stat);
    const quark = { quarkdrive: { bestStat: stat } };
    bad('calculator-exception', withAttacker({ species: 'Iron Treads', ability: 'quarkdrive', volatiles: quark }), stat);
  });

  it.each([
    ['an empty array', []],
    ['a non-array hit', [[1], 2]],
    ['an empty hit', [[]]],
    ['NaN', Number.NaN],
    ['a NaN roll', [1, Number.NaN]],
    ['a string', 'x'],
  ])('normaliseDamage rejects %s', (_label, damage) => {
    expect(() => normaliseDamage(damage as never)).toThrow(AdapterError);
    try {
      normaliseDamage(damage as never);
    } catch (error) {
      expect((error as AdapterError).reason).toBe('calculator-exception');
    }
  });

  it.each([
    ['no layers', {}],
    ['0 layers', { layers: 0 }],
    ['4 layers', { layers: 4 }],
    ['1.5 layers', { layers: 1.5 }],
  ])('rejects a spikes condition with %s', (_label, spikes) => {
    bad('calculator-exception', withAttacker({}, { spikes }), 'spikes');
    bad('calculator-exception', query({ move: 'earthquake', defender: side(pokemon({ species: 'Heatran' }), { spikes }) }), 'spikes');
  });

  it('accepts one to three layers of spikes and no spikes', () => {
    for (const layers of [1, 2, 3]) {
      expect(() => damageRolls(withAttacker({}, { spikes: { layers } }))).not.toThrow();
    }
    expect(() => damageRolls(withAttacker({}))).not.toThrow();
  });

  it.each([
    ['hp 0', { hp: 0 }, 'hp'],
    ['hp NaN', { hp: Number.NaN }, 'hp'],
    ['hp 1.5', { hp: 1.5 }, 'hp'],
    ['level 0', { level: 0 }, 'level'],
    ['level 101', { level: 101 }, 'level'],
  ])('rejects %s', (_label, overrides, text) => {
    bad('calculator-exception', withAttacker(overrides as Partial<CalcPokemon>), text);
  });

  it('reports an HP above the calculator maximum instead of clamping it', () => {
    const max = fullHp('Garchomp');
    const e = reasonOf(withAttacker({ hp: max + 1 }));
    expect(e.reason).toBe('calculator-exception');
    expect(e.message).toContain('maximum HP');
    expect(e.message).toContain(String(max));
    expect(e.message).toContain(String(max + 1));
  });

  const unknowns: [string, DamageQuery][] = [
    ['Not A Move', query({ move: 'Not A Move' })],
    ['notanitem', query({ move: 'earthquake', attacker: side(pokemon({ item: 'notanitem' })) })],
    ['notanability', query({ move: 'earthquake', defender: side(pokemon({ species: 'Heatran', ability: 'notanability' })) })],
    ['Grumpy', query({ move: 'earthquake', attacker: side(pokemon({ nature: 'Grumpy' })) })],
    ['sleepy', query({ move: 'earthquake', attacker: side(pokemon({ status: 'sleepy' })) })],
    ['hailstorm9', query({ move: 'earthquake', field: { weather: { id: 'hailstorm9' }, terrain: null } })],
    ['lavaterrain', query({ move: 'earthquake', field: { weather: null, terrain: { id: 'lavaterrain' } } })],
    ['Bogus', query({ move: 'earthquake', attacker: side(pokemon({ terastallized: 'Bogus' })) })],
    ['X', query({ move: 'earthquake', attacker: side(pokemon({ gender: 'X' })) })],
    // Names every JavaScript object inherits. A plain table lookup finds them.
    ['constructor', query({ move: 'constructor' })],
    ['toString', query({ move: 'earthquake', attacker: side(pokemon({ item: 'toString' })) })],
    ['valueOf', query({ move: 'earthquake', attacker: side(pokemon({ ability: 'valueOf' })) })],
    ['hasOwnProperty', query({ move: 'earthquake', attacker: side(pokemon({ nature: 'hasOwnProperty' })) })],
    ['isPrototypeOf', query({ move: 'earthquake', attacker: side(pokemon({ terastallized: 'isPrototypeOf' })) })],
    ['constructor', query({ move: 'earthquake', field: { weather: { id: 'constructor' }, terrain: null } })],
    ['toString', query({ move: 'earthquake', field: { weather: null, terrain: { id: 'toString' } } })],
  ];
  it.each(unknowns)('rejects the unknown value %s', (value, q) => {
    const e = reasonOf(q);
    expect(e.reason).toBe('calculator-exception');
    expect(e.message).toContain(value);
  });

  it('wraps an exception thrown inside the calculator, keeping the message and cause', () => {
    const original = new Error('calculator blew up');
    vi.spyOn(Field.prototype, 'clone').mockImplementation(() => {
      throw original;
    });
    const e = reasonOf(query({ move: 'earthquake' }));
    expect(e.reason).toBe('calculator-exception');
    expect(e.message).toContain('calculator blew up');
    expect(e.cause).toBe(original);
  });
});

describe('species lookup', () => {
  it('reports support and the calculator name', () => {
    expect(supportsSpecies('Garchomp')).toBe(true);
    expect(supportsSpecies('Furfrou-Dandy')).toBe(false);
    expect(calcSpeciesName('Garchomp')).toBe('Garchomp');
    expect(calcSpeciesName('garchomp')).toBe('Garchomp');
    expect(calcSpeciesName('Furfrou-Dandy')).toBeNull();
  });

  it('ignores inherited object keys', () => {
    expect(calcSpeciesName('constructor')).toBeNull();
    expect(supportsSpecies('toString')).toBe(false);
  });

  it('maps a cosmetic forme to its base species, with the same rolls', () => {
    expect(calcSpeciesName('Gastrodon-East')).toBe('Gastrodon');
    expect(supportsSpecies('Gastrodon-East')).toBe(true);
    const asAttacker = (species: string) => rollsOf(query({ move: 'earthquake', attacker: side(pokemon({ species })) }));
    const asDefender = (species: string) => rollsOf(query({ move: 'earthquake', defender: side(pokemon({ species })) }));
    expect(asAttacker('Gastrodon-East')).toEqual(asAttacker('Gastrodon'));
    expect(asDefender('Gastrodon-East')).toEqual(asDefender('Gastrodon'));
  });
});
