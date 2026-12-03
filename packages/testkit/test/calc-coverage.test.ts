// Task S0-09, the calculator's species coverage: every species and forme a level 1 format can field is
// either built by calc-adapter or listed, with a reason, in fixtures/golden/calc-unsupported.json, and
// never both. Also shows that each cosmetic forme mapping is between identical species and is used,
// and that a query with an unsupported name throws unsupported-species instead of returning a result.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AdapterError, toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { COSMETIC_FORME_BASE, calcSpeciesName, damageRolls, supportsSpecies } from '@battlelens/calc-adapter';
import type { CalcPokemon, DamageQuery, DamageRolls } from '@battlelens/calc-adapter';
import { fieldableSpecies, speciesInfo } from '@battlelens/sim-adapter';
import type { SpeciesInfo } from '@battlelens/sim-adapter';

interface Unsupported {
  readonly name: string;
  readonly reason: string;
}
interface UnsupportedFile {
  readonly description: string;
  readonly formats: Record<string, Unsupported[]>;
}

const golden = JSON.parse(
  readFileSync(new URL('../../../fixtures/golden/calc-unsupported.json', import.meta.url), 'utf8'),
) as UnsupportedFile;

const formats = Object.keys(golden.formats);
const RANDOM = 'gen9randombattle';
const MAPPINGS = Object.entries(COSMETIC_FORME_BASE);

/** A real simulator forme (Shellos-East) that the calculator lacks and COSMETIC_FORME_BASE does not map. */
const REAL_UNSUPPORTED = 'Shellos-East';

const ZERO_STATS = { hp: 85, atk: 85, def: 85, spa: 85, spd: 85, spe: 85 };
const MAX_IV = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };

function pokemon(species: string, ability: string): CalcPokemon {
  return {
    species,
    level: 100,
    item: '',
    ability,
    nature: '',
    evs: ZERO_STATS,
    ivs: MAX_IV,
    boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    status: '',
    // The adapter refuses an HP above the calculator's maximum for the species; 1 is valid for all of them.
    hp: 1,
    terastallized: null,
    gender: '',
    volatiles: {},
  };
}

const GARCHOMP = pokemon('Garchomp', 'Rough Skin');

function tackle(attacker: CalcPokemon, defender: CalcPokemon): DamageQuery {
  return {
    attacker: { active: attacker, conditions: {} },
    defender: { active: defender, conditions: {} },
    field: { weather: null, terrain: null },
    move: 'Tackle',
  };
}

function asAttacker(entry: SpeciesInfo): DamageRolls {
  return damageRolls(tackle(pokemon(entry.name, entry.abilities[0] ?? ''), GARCHOMP));
}
function asDefender(entry: SpeciesInfo): DamageRolls {
  return damageRolls(tackle(GARCHOMP, pokemon(entry.name, entry.abilities[0] ?? '')));
}

/** The names that are neither buildable nor listed, and the listed names that build. */
function classify(
  names: readonly string[],
  builds: (name: string) => boolean,
  listed: readonly string[],
): { neither: string[]; both: string[] } {
  const isListed = new Set(listed);
  const neither: string[] = [];
  const both: string[] = [];
  for (const name of names) {
    const built = builds(name);
    if (!built && !isListed.has(name)) neither.push(name);
    if (built && isListed.has(name)) both.push(name);
  }
  return { neither, both };
}

/** Builds only when the calculator supports the name and both Tackle queries return rolls. A throw fails the test. */
function buildsThroughCalculator(entry: SpeciesInfo): boolean {
  if (!supportsSpecies(entry.name)) return false;
  try {
    asAttacker(entry);
    asDefender(entry);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${entry.name} is supported but its damage query threw: ${message}`, { cause: error });
  }
  return true;
}

describe('the format list is data', () => {
  it('names gen9randombattle', () => {
    expect(formats).toContain(RANDOM);
  });

  it('has well-formed entries, each a fieldable name, with no duplicates', () => {
    for (const format of formats) {
      const fieldable = new Set(fieldableSpecies(toFormatId(format) as FormatId).map((s) => s.name));
      const entries = golden.formats[format] ?? [];
      const seen = new Set<string>();
      for (const entry of entries) {
        expect(typeof entry.name, `${format} entry name`).toBe('string');
        expect(entry.name.length, `${format} entry name`).toBeGreaterThan(0);
        expect(typeof entry.reason, `${entry.name} reason`).toBe('string');
        expect(entry.reason.trim().length, `${entry.name} reason`).toBeGreaterThan(0);
        expect(seen.has(entry.name), `${format} lists ${entry.name} twice`).toBe(false);
        seen.add(entry.name);
        expect(fieldable.has(entry.name), `${format} cannot field ${entry.name}`).toBe(true);
      }
    }
  });
});

describe('calculator coverage of the fieldable names', () => {
  it('builds every fieldable name or lists it as unsupported, and never both', { timeout: 30_000 }, () => {
    for (const format of formats) {
      const entries = fieldableSpecies(toFormatId(format) as FormatId);
      const byName = new Map(entries.map((e) => [e.name, e]));
      const listed = (golden.formats[format] ?? []).map((e) => e.name);
      const { neither, both } = classify(
        entries.map((e) => e.name),
        (name) => buildsThroughCalculator(byName.get(name) as SpeciesInfo),
        listed,
      );
      expect(neither, `${format}: fieldable, not buildable and not listed`).toEqual([]);
      expect(both, `${format}: listed, but now builds`).toEqual([]);
    }
  });

  it('throws unsupported-species for every listed name, as attacker and as defender', () => {
    for (const format of formats) {
      for (const { name } of golden.formats[format] ?? []) {
        const entry = speciesInfo(toFormatId(format) as FormatId, name);
        for (const run of [asAttacker, asDefender]) {
          expect(() => run(entry), `${name} via ${run.name}`).toThrow(AdapterError);
          try {
            run(entry);
          } catch (error) {
            expect((error as AdapterError).reason).toBe('unsupported-species');
          }
        }
      }
    }
  });

  it('throws unsupported-species for a real simulator forme the calculator lacks', () => {
    const entry = speciesInfo(toFormatId('gen9nationaldexag'), REAL_UNSUPPORTED);
    expect(supportsSpecies(entry.name)).toBe(false);
    expect(COSMETIC_FORME_BASE[entry.name]).toBeUndefined();
    for (const run of [asAttacker, asDefender]) {
      let thrown: unknown;
      try {
        run(entry);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AdapterError);
      expect((thrown as AdapterError).reason).toBe('unsupported-species');
    }
  });

  it('logs the counts that were measured', { timeout: 30_000 }, () => {
    for (const format of formats) {
      const entries = fieldableSpecies(toFormatId(format) as FormatId);
      const unsupported = (golden.formats[format] ?? []).length;
      const mapped = entries.filter((e) => COSMETIC_FORME_BASE[e.name] !== undefined).length;
      const direct = entries.filter((e) => COSMETIC_FORME_BASE[e.name] === undefined && supportsSpecies(e.name)).length;
      console.log(
        `S0-09 coverage ${format}: ${entries.length} names, ${mapped} mapped to a base species, ${unsupported} unsupported`,
      );
      expect(mapped + direct + unsupported).toBe(entries.length);
    }
  });
});

describe('cosmetic forme mappings', () => {
  const format = toFormatId(RANDOM);
  const fieldable = new Set(fieldableSpecies(format).map((s) => s.name));

  it('are between identical species', () => {
    for (const [forme, base] of MAPPINGS) {
      const f = speciesInfo(format, forme);
      const b = speciesInfo(format, base);
      expect(f.baseStats, forme).toEqual(b.baseStats);
      expect(f.types, forme).toEqual(b.types);
      expect(f.abilities, forme).toEqual(b.abilities);
      expect(f.cosmeticOf, forme).toBe(base);
      expect(fieldable.has(forme), `${forme} is fieldable`).toBe(true);
    }
  });

  it('are needed and used', { timeout: 30_000 }, () => {
    for (const [forme, base] of MAPPINGS) {
      const resolved = calcSpeciesName(forme);
      expect(resolved, forme).not.toBeNull();
      expect(resolved, forme).toBe(calcSpeciesName(base));
      const f = speciesInfo(format, forme);
      const b = speciesInfo(format, base);
      expect(asAttacker(f), `${forme} as attacker`).toEqual(asAttacker(b));
      expect(asDefender(f), `${forme} as defender`).toEqual(asDefender(b));
    }
  });
});

describe('the coverage check can fail', () => {
  it('reports a name that neither builds nor is listed', () => {
    const result = classify(['A', 'B'], (name) => name === 'A', []);
    expect(result).toEqual({ neither: ['B'], both: [] });
  });

  it('reports a listed name that builds', () => {
    const result = classify(['A', 'B'], () => true, ['B']);
    expect(result).toEqual({ neither: [], both: ['B'] });
  });

  it('accepts a listed name that does not build', () => {
    const result = classify(['A', 'B'], (name) => name === 'A', ['B']);
    expect(result).toEqual({ neither: [], both: [] });
  });
});
