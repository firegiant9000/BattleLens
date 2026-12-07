// S0-09: the simulator against @smogon/calc, a port of round 2's Experiment G1. For turn-one matchups
// p1 uses each damaging single-hit move on p2 across seeded copies of one battle, and every observed
// hit is checked against the calculator's roll set. Nothing here turns a calculator failure into a number.
import { AdapterError, toSeed } from '@battlelens/core';
import type { FormatId, SideId } from '@battlelens/core';
import { damageRolls, moveCategory } from '@battlelens/calc-adapter';
import type { DamageRolls } from '@battlelens/calc-adapter';
import { create, legalActions, logOf, moveInfo, requestOf, reseed, restore, snapshot, step, truthOf } from '@battlelens/sim-adapter';
import type { BattleTruth, PokemonTruth, SimBattle } from '@battlelens/sim-adapter';
import { seed4 } from './random.js';
import type { Tier } from './tier.js';

export interface Matchup {
  readonly format: FormatId;
  /** Packed teams. p1 attacks. */
  readonly teams: Readonly<Record<SideId, string>>;
}

/** Counters for one format. Every damaging move of every matchup is a case and ends in exactly one of the first five. */
export interface FormatCounters {
  cases: number;
  notSelectable: number;
  unsupported: number;
  multiHit: number;
  /** Seeded copies in which p1 did not use the move, or p2 acted first or switched, or nothing was dealt. */
  didNotMove: number;
  defenderFirst: number;
  noDamage: number;
  misses: number;
  hits: number;
  hitsInside: number;
  naiveHitsInside: number;
  crits: number;
  critsInside: number;
  naiveCritsInside: number;
  /** Queries asked a second time with both Pokémon described by their stats. */
  statsCompared: number;
  /** Of those, the ones whose roll set differs from the spread-described query's. */
  statsDifferent: number;
  /** Moves of an attacker whose category in the calculator differs from the simulator's. */
  categoryDifferent: number;
}

export type MismatchKind = 'hit' | 'crit';

/** A matchup whose simulated damage fell outside the corrected calculator's roll set. Identity: format, kind, matchup. */
export interface Mismatch {
  readonly format: FormatId;
  readonly kind: MismatchKind;
  readonly matchup: string;
  /** Sorted unique damage values the simulator dealt. For diagnosis only. */
  observed: number[];
  /** `min-max` of the corrected roll set that was used. */
  calculator: string;
  count: number;
  events: string[];
  attackerLevel: number;
  defenderLevel: number;
  attackerTera?: string;
  defenderTera?: string;
  attackerBoosts?: Record<string, number>;
  defenderBoosts?: Record<string, number>;
  weather: string | null;
  terrain: string | null;
}

export interface DifferentialRecord {
  readonly formats: Record<string, FormatCounters>;
  readonly mismatches: Mismatch[];
  /** Sorted unique names of the species of every matchup the calculator could not build. */
  readonly unsupportedSpecies: string[];
}

export interface DifferentialResult {
  readonly record: DifferentialRecord;
  /** Everything that should never happen. A caller asserts this is empty. */
  readonly errors: string[];
}

export interface KnownMismatch {
  readonly format: string;
  readonly kind: MismatchKind;
  readonly matchup: string;
  readonly reason: string;
}

const SEEDS_PER_MOVE = 12;

function emptyCounters(): FormatCounters {
  return {
    cases: 0,
    notSelectable: 0,
    unsupported: 0,
    multiHit: 0,
    didNotMove: 0,
    defenderFirst: 0,
    noDamage: 0,
    misses: 0,
    hits: 0,
    hitsInside: 0,
    naiveHitsInside: 0,
    crits: 0,
    critsInside: 0,
    naiveCritsInside: 0,
    statsCompared: 0,
    statsDifferent: 0,
    categoryDifferent: 0,
  };
}

/** The counters of all formats added together. */
export function totalCounters(record: DifferentialRecord): FormatCounters {
  const total = emptyCounters();
  for (const counters of Object.values(record.formats)) {
    for (const key of Object.keys(total) as (keyof FormatCounters)[]) total[key] += counters[key];
  }
  return total;
}

const identityOf =(entry: { format: string; kind: string; matchup: string }): string =>
  `${entry.format}\u0000${entry.kind}\u0000${entry.matchup}`;

const describeIdentity = (entry: { format: string; kind: string; matchup: string }): string =>
  `[${entry.format}/${entry.kind}] ${entry.matchup}`;

function isTeamPreview(battle: SimBattle): boolean {
  const text = requestOf(battle, 'p1');
  if (text === null) return false;
  return (JSON.parse(text) as { teamPreview?: boolean }).teamPreview === true;
}

function rollSet(result: DamageRolls): number[] | null {
  return result.kind === 'single' ? [...result.rolls] : null;
}

/**
 * Whether an observed damage agrees with a roll set. `allOfIt` is the target's remaining HP when the hit
 * took all of it, or would have: then the highest roll has to reach that much. Otherwise it is `null`
 * and the damage has to be one of the rolls.
 */
function isInside(set: readonly number[], damage: number, allOfIt: number | null): boolean {
  return set.includes(damage) || (allOfIt !== null && Math.max(...set) >= allOfIt);
}

/**
 * Whether a log line says that the defender's Focus Sash or Sturdy kept it at 1 HP. The damage shown
 * is then its remaining HP less one, and the hit would have taken all of it. The owner ruled on 2026-12-02
 * that this is damage capped by remaining HP (decision 0008); no other effect is read this way.
 */
function leftAtOneHp(line: string): boolean {
  const [, kind, who, what, more] = line.split('|');
  // A further field is a `[from]`: an item knocked off or an ability revealed, not one that held.
  if (!who?.startsWith('p2a') || more !== undefined) return false;
  return (kind === '-enditem' && what === 'Focus Sash') || (kind === '-ability' && what === 'Sturdy');
}

const EVENT_PREFIXES = ['|-activate|', '|-enditem|', '|-item|', '|-ability|', '|-formechange|', '|-sidestart|', '|-start|'];

function nonZeroBoosts(boosts: PokemonTruth['boosts']): Record<string, number> | undefined {
  const entries = Object.entries(boosts).filter(([, value]) => value !== 0);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

const describePokemon = (p: PokemonTruth): string => `${p.species} [${p.ability}/${p.item || 'no item'}]`;

const messageOf = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

/** Runs every matchup. Failures go to `errors` and the run carries on with the next matchup. */
export function runDifferential(matchups: readonly Matchup[]): DifferentialResult {
  const formats: Record<string, FormatCounters> = {};
  const found = new Map<string, Mismatch>();
  const unsupportedSpecies = new Set<string>();
  const errors: string[] = [];

  const runMatchup = (matchup: Matchup, index: number): void => {
    const { format } = matchup;
    const counters = (formats[format] ??= emptyCounters());
    const battle = create({ format, seed: toSeed([1, 2, 3, 4]), teams: matchup.teams });
    if (isTeamPreview(battle)) step(battle, { p1: { kind: 'default' }, p2: { kind: 'default' } });
    const truth: BattleTruth = truthOf(battle);
    const attacker = truth.sides.p1.active;
    const defender = truth.sides.p2.active;
    if (!attacker || !defender) {
      errors.push(`${format} matchup ${index}: a side has no active Pokemon after the start`);
      return;
    }
    const text = snapshot(battle);
    const opponent = legalActions(battle, 'p2', 'omniscient')[0];
    if (!opponent) {
      errors.push(`${format} matchup ${index}: p2 has no legal action`);
      return;
    }
    const selectable = legalActions(battle, 'p1', 'omniscient');
    const field = { weather: truth.weather, terrain: truth.terrain };
    const hpBefore = defender.hp;

    attacker.moves.forEach((slotMove, k) => {
      const info = moveInfo(format, slotMove.id);
      if (moveCategory(info.id) !== info.category) counters.categoryDifferent++;
      if (info.category === 'Status') return;
      counters.cases++;
      const action = { kind: 'move', slot: k + 1 } as const;
      if (!selectable.some((a) => a.kind === 'move' && a.slot === action.slot && a.modifier === undefined)) {
        counters.notSelectable++;
        return;
      }
      const matchupName = `${describePokemon(attacker)} ${info.name} -> ${describePokemon(defender)}`;
      const where = `${format} matchup ${index}, ${matchupName}`;
      const query = (critical: boolean, mode: 'corrected' | 'naive'): DamageRolls =>
        damageRolls({
          attacker: { active: attacker, conditions: truth.sides.p1.conditions },
          defender: { active: defender, conditions: truth.sides.p2.conditions },
          field,
          move: info.id,
          critical,
          mode,
        });

      let corrected: DamageRolls;
      let correctedCrit: DamageRolls;
      let naive: DamageRolls;
      let naiveCrit: DamageRolls;
      try {
        corrected = query(false, 'corrected');
        correctedCrit = query(true, 'corrected');
        naive = query(false, 'naive');
        naiveCrit = query(true, 'naive');
      } catch (error) {
        if (error instanceof AdapterError && error.reason === 'unsupported-species') {
          counters.unsupported++;
          unsupportedSpecies.add(attacker.species);
          unsupportedSpecies.add(defender.species);
        } else {
          errors.push(`${where}: ${messageOf(error)}`);
        }
        return;
      }
      if (corrected.kind === 'multi' || info.multiHit) {
        counters.multiHit++;
        return;
      }
      const sets = [corrected, correctedCrit, naive, naiveCrit].map(rollSet);
      const [set, critSet, naiveSet, naiveCritSet] = sets;
      if (!set || !critSet || !naiveSet || !naiveCritSet) {
        errors.push(`${where}: the calculator returned a multi-hit result for a single-hit move`);
        return;
      }

      let described: DamageRolls;
      try {
        described = damageRolls({
          attacker: { active: { ...attacker, statsGiven: true }, conditions: truth.sides.p1.conditions },
          defender: { active: { ...defender, statsGiven: true }, conditions: truth.sides.p2.conditions },
          field,
          move: info.id,
          critical: false,
          mode: 'corrected',
        });
      } catch (error) {
        errors.push(`${where}: the query with both Pokemon described by their stats threw: ${messageOf(error)}`);
        return;
      }
      counters.statsCompared++;
      const describedSet = rollSet(described);
      if (!describedSet || describedSet.length !== set.length || describedSet.some((roll, i) => roll !== set[i])) {
        counters.statsDifferent++;
      }

      for (let s = 0; s < SEEDS_PER_MOVE; s++) {
        const copy = restore(text);
        reseed(copy, seed4(31337 + s * 101 + k));
        const before = logOf(copy).length;
        try {
          step(copy, { p1: action, p2: opponent });
        } catch (error) {
          errors.push(`${where}, seed ${s}: step threw for a listed action: ${messageOf(error)}`);
          continue;
        }
        const lines = logOf(copy).slice(before);
        const firstOwn = lines.findIndex((l) => l.startsWith('|move|p1a'));
        if (firstOwn === -1) {
          counters.didNotMove++;
          continue;
        }
        let end = lines.findIndex((l, i) => i > firstOwn && l.startsWith('|move|p2a'));
        if (end === -1) end = lines.length;
        const window = lines.slice(firstOwn + 1, end);
        const crit = window.some((l) => l.startsWith('|-crit|'));
        const miss = window.some((l) => l.startsWith('|-miss|'));
        const damageLine = window.find((l) => l.startsWith('|-damage|p2a') && !l.includes('[from]'));
        let damage: number | null = null;
        if (damageLine !== undefined) {
          const token = (damageLine.split('|')[3] ?? '').split(' ')[0] ?? '';
          const after = token === '0' ? 0 : Number.parseInt(token.split('/')[0] ?? '', 10);
          damage = hpBefore - after;
        }
        if (miss) {
          counters.misses++;
          continue;
        }
        if (damage === null) {
          counters.noDamage++;
          continue;
        }
        const defenderFirst = (() => {
          const own = lines.findIndex((l) => l.startsWith('|move|p1a'));
          const theirs = lines.findIndex((l) => l.startsWith('|move|p2a'));
          return theirs > -1 && theirs < own;
        })();
        if (defenderFirst || lines.some((l) => l.startsWith('|switch|p2a'))) {
          counters.defenderFirst++;
          continue;
        }
        // Capped by remaining HP: the target fainted, or a logged Focus Sash or Sturdy left it at 1 HP.
        const capped = damage === hpBefore || (damage === hpBefore - 1 && window.some(leftAtOneHp)) ? hpBefore : null;
        const used = crit ? critSet : set;
        const inside = isInside(used, damage, capped);
        if (crit) {
          counters.crits++;
          if (inside) counters.critsInside++;
          if (isInside(naiveCritSet, damage, capped)) counters.naiveCritsInside++;
        } else {
          counters.hits++;
          if (inside) counters.hitsInside++;
          if (isInside(naiveSet, damage, capped)) counters.naiveHitsInside++;
        }
        if (inside) continue;

        const kind: MismatchKind = crit ? 'crit' : 'hit';
        const key = identityOf({ format, kind, matchup: matchupName });
        let entry = found.get(key);
        if (!entry) {
          const attackerBoosts = nonZeroBoosts(attacker.boosts);
          const defenderBoosts = nonZeroBoosts(defender.boosts);
          entry = {
            format,
            kind,
            matchup: matchupName,
            observed: [],
            calculator: `${Math.min(...used)}-${Math.max(...used)}`,
            count: 0,
            events: [],
            attackerLevel: attacker.level,
            defenderLevel: defender.level,
            ...(attacker.terastallized && { attackerTera: attacker.terastallized }),
            ...(defender.terastallized && { defenderTera: defender.terastallized }),
            ...(attackerBoosts && { attackerBoosts }),
            ...(defenderBoosts && { defenderBoosts }),
            weather: truth.weather?.id ?? null,
            terrain: truth.terrain?.id ?? null,
          };
          found.set(key, entry);
        }
        entry.count++;
        if (!entry.observed.includes(damage)) entry.observed = [...entry.observed, damage].sort((a, b) => a - b);
        for (const line of window) {
          if (!EVENT_PREFIXES.some((p) => line.startsWith(p))) continue;
          const event = line.split('|').slice(1, 4).join('|');
          if (!entry.events.includes(event)) entry.events.push(event);
        }
      }
    });
  };

  matchups.forEach((matchup, index) => {
    try {
      runMatchup(matchup, index);
    } catch (error) {
      errors.push(`${matchup.format} matchup ${index}: ${messageOf(error)}`);
    }
  });

  return {
    record: { formats, mismatches: [...found.values()], unsupportedSpecies: [...unsupportedSpecies].sort() },
    errors,
  };
}

/** Checks the parsed golden file's list: non-empty strings, kind hit or crit, no duplicate identity. */
export function parseKnownMismatches(value: unknown): KnownMismatch[] {
  const list = (value as { mismatches?: unknown } | null)?.mismatches;
  if (!Array.isArray(list)) throw new TypeError('known mismatches: "mismatches" must be an array');
  const seen = new Set<string>();
  return list.map((raw: unknown, i) => {
    const entry = raw as Partial<Record<keyof KnownMismatch, unknown>> | null;
    const text = (field: 'format' | 'matchup' | 'reason'): string => {
      const v = entry?.[field];
      if (typeof v !== 'string' || v.trim() === '') throw new TypeError(`known mismatches[${i}]: "${field}" must be a non-empty string`);
      return v;
    };
    const format = text('format');
    const matchup = text('matchup');
    const reason = text('reason');
    const kind = entry?.kind;
    if (kind !== 'hit' && kind !== 'crit') throw new TypeError(`known mismatches[${i}]: "kind" must be "hit" or "crit"`);
    const key = identityOf({ format, kind, matchup });
    if (seen.has(key)) throw new TypeError(`known mismatches[${i}]: duplicate entry ${describeIdentity({ format, kind, matchup })}`);
    seen.add(key);
    return { format, kind, matchup, reason };
  });
}

const atLeast99 = (inside: number, total: number): boolean => total > 0 && inside * 1000 >= total * 990;

/** The whole pass rule. An empty list means the record passes the tier. */
export function differentialProblems(record: DifferentialRecord, known: readonly KnownMismatch[], tier: Tier): string[] {
  const problems: string[] = [];
  const knownKeys = new Set(known.map(identityOf));
  const foundKeys = new Set(record.mismatches.map(identityOf));

  for (const mismatch of record.mismatches) {
    if (!knownKeys.has(identityOf(mismatch))) {
      problems.push(
        `not on the known list: ${describeIdentity(mismatch)} (simulator ${mismatch.observed.join(',')}, calculator ${mismatch.calculator})`,
      );
    }
  }

  for (const [format, c] of Object.entries(record.formats)) {
    if (c.statsDifferent > 0) problems.push(`${format}: ${c.statsDifferent} of ${c.statsCompared} queries described by stats give other rolls than the spread-described query`);
    if (c.categoryDifferent > 0) problems.push(`${format}: ${c.categoryDifferent} moves have a category in the calculator that differs from the simulator's`);
  }

  const total = totalCounters(record);
  if (total.hits === 0) problems.push('no non-critical hit was observed');
  const corrected = total.hitsInside + total.critsInside;
  const naive = total.naiveHitsInside + total.naiveCritsInside;
  if (naive >= corrected) problems.push(`naive mode (${naive} inside) does not score strictly lower than corrected mode (${corrected} inside)`);

  if (tier === 'smoke') {
    const observed = total.hits + total.crits;
    if (observed > 0 && corrected * 100 < observed * 95) {
      problems.push(`agreement ${corrected} of ${observed} is below 95%`);
    }
    return problems;
  }

  for (const [format, c] of Object.entries(record.formats)) {
    if (!atLeast99(c.hitsInside, c.hits)) problems.push(`${format}: non-critical agreement ${c.hitsInside} of ${c.hits} is below 99.0%`);
    if (!atLeast99(c.critsInside, c.crits)) problems.push(`${format}: critical agreement ${c.critsInside} of ${c.crits} is below 99.0%`);
  }
  for (const entry of known) {
    if (!foundKeys.has(identityOf(entry))) problems.push(`on the known list but not found: ${describeIdentity(entry)}`);
  }
  return problems;
}
