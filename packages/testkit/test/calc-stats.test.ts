// calc-adapter's stats description and maximum HP against the simulator's own values. calc-adapter's
// tests cannot import the simulator, so the comparisons that need a battle live here.
import { describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action } from '@battlelens/core';
import { damageRolls, maxHpOf } from '@battlelens/calc-adapter';
import type { CalcPokemon } from '@battlelens/calc-adapter';
import { create, importTeam, step, truthOf } from '@battlelens/sim-adapter';
import type { PokemonTruth } from '@battlelens/sim-adapter';

const FORMAT = toFormatId('gen9nationaldexag');
const DEFAULT: Action = { kind: 'default' };

function lead(p1: string, p2: string): readonly [PokemonTruth, PokemonTruth] {
  const battle = create({
    format: FORMAT,
    seed: toSeed([1, 2, 3, 4]),
    teams: { p1: importTeam(p1), p2: importTeam(p2) },
  });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  const truth = truthOf(battle);
  return [truth.sides.p1.team[0]!, truth.sides.p2.team[0]!];
}

const GARCHOMP = 'Garchomp @ Life Orb\nAbility: Rough Skin\nLevel: 77\nEVs: 252 Atk / 4 HP\nIVs: 20 Spe\nAdamant Nature\n- Earthquake\n- Outrage\n- Stone Edge\n- Swords Dance';
const HEATRAN = 'Heatran @ Leftovers\nAbility: Flash Fire\nLevel: 88\nEVs: 252 HP / 100 Def\nBold Nature\n- Magma Storm\n- Toxic\n- Earth Power\n- Protect';
const SHEDINJA = 'Shedinja @ Focus Sash\nAbility: Wonder Guard\nLevel: 63\nEVs: 252 HP\n- Shadow Sneak\n- Protect\n- X-Scissor\n- Swords Dance';

function calcOf(t: PokemonTruth, described: boolean): CalcPokemon {
  return {
    species: t.species,
    level: t.level,
    item: t.item,
    ability: t.ability,
    nature: t.nature,
    evs: t.evs,
    ivs: t.ivs,
    boosts: t.boosts,
    status: t.status,
    hp: t.hp,
    terastallized: t.terastallized,
    gender: t.gender,
    volatiles: {},
    ...(described && {
      statsGiven: true,
      maxHp: t.maxHp,
      stats: t.stats,
      evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      ivs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      nature: '',
    }),
  };
}

describe('calc-adapter against the simulator', () => {
  it('a Pokémon described by the simulator\'s stats gives the rolls of the one described by its spread', () => {
    const [a, d] = lead(GARCHOMP, HEATRAN);
    for (const move of ['earthquake', 'outrage', 'stoneedge', 'swordsdance']) {
      for (const mode of ['corrected', 'naive'] as const) {
        const field = { weather: null, terrain: null };
        const plain = damageRolls({
          move, mode, field,
          attacker: { active: calcOf(a, false), conditions: {} },
          defender: { active: calcOf(d, false), conditions: {} },
        });
        const described = damageRolls({
          move, mode, field,
          attacker: { active: calcOf(a, true), conditions: {} },
          defender: { active: calcOf(d, true), conditions: {} },
        });
        expect(described).toEqual(plain);
      }
    }
  });

  it('maxHpOf equals the simulator\'s maximum HP, and is 1 for Shedinja', () => {
    const [garchomp, heatran] = lead(GARCHOMP, HEATRAN);
    for (const t of [garchomp, heatran]) {
      expect(maxHpOf({ species: t.species, level: t.level, evs: t.evs, ivs: t.ivs })).toBe(t.maxHp);
    }
    const [shedinja] = lead(SHEDINJA, HEATRAN);
    expect(shedinja.maxHp).toBe(1);
    expect(maxHpOf({ species: shedinja.species, level: shedinja.level, evs: shedinja.evs, ivs: shedinja.ivs })).toBe(1);
  });
});
