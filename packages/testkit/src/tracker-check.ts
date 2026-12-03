import type { SideId } from '@battlelens/core';
import type { BattleTruth, PokemonTruth } from '@battlelens/sim-adapter';
import type { TrackedBattle, TrackedPokemon } from '@battlelens/tracker';

export const TRACKER_CHECKS = ['ownHp', 'oppHp', 'status', 'boosts', 'weather', 'hazards', 'movesSubset'] as const;
export type TrackerCheck = (typeof TRACKER_CHECKS)[number];
export const HAZARD_IDS = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'] as const;
export interface TrackerMismatch {
  readonly check: TrackerCheck;
  readonly detail: string;
}

const STAGES = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'] as const;

function boostText(boosts: Readonly<Record<(typeof STAGES)[number], number>>): string {
  return STAGES.map((stage) => `${stage}${boosts[stage]}`).join(',');
}

/**
 * Compares what a tracker fed `own`'s protocol stream holds with ground truth.
 * Returns `null` when the position is not compared: in the truth, a side has no active Pokémon or an
 * active Pokémon has 0 HP. Otherwise returns one entry per failed check, in TRACKER_CHECKS order;
 * an empty array means all seven hold.
 */
export function trackerMismatches(view: TrackedBattle, truth: BattleTruth, own: SideId): TrackerMismatch[] | null {
  const opp: SideId = own === 'p1' ? 'p2' : 'p1';
  const trueOwn = truth.sides[own].active;
  const trueOpp = truth.sides[opp].active;
  if (!trueOwn || !trueOpp || trueOwn.hp === 0 || trueOpp.hp === 0) return null;

  const viewOwn = view.sides[own].active;
  const viewOpp = view.sides[opp].active;
  const missing = (side: SideId): string => `${side} tracker has no active Pokémon`;
  const out: TrackerMismatch[] = [];
  const fail = (check: TrackerCheck, detail: string): void => {
    out.push({ check, detail });
  };

  // Both-sides checks: each side yields a failure text or null, and the texts are joined into one detail.
  const bothSides = (
    check: TrackerCheck,
    compare: (side: SideId, tracked: TrackedPokemon, actual: PokemonTruth) => string | null,
  ): void => {
    const problems: string[] = [];
    for (const [side, tracked, actual] of [
      [own, viewOwn, trueOwn],
      [opp, viewOpp, trueOpp],
    ] as const) {
      const problem = tracked ? compare(side, tracked, actual) : missing(side);
      if (problem !== null) problems.push(problem);
    }
    if (problems.length > 0) fail(check, problems.join('; '));
  };

  // 1. Own HP is exact.
  if (!viewOwn) fail('ownHp', missing(own));
  else if (viewOwn.hp !== trueOwn.hp || viewOwn.maxHp !== trueOwn.maxHp) {
    fail('ownHp', `own hp tracker ${viewOwn.hp}/${viewOwn.maxHp} truth ${trueOwn.hp}/${trueOwn.maxHp}`);
  }

  // 2. Opposing HP is a fraction, within one point. The two fractions are compared over their common
  // denominator, in whole numbers, so a difference of exactly one point is not lost to rounding. A
  // denominator of 0, or a value that is not a number, fails.
  if (!viewOpp) fail('oppHp', missing(opp));
  else {
    const apart = Math.abs(trueOpp.hp * viewOpp.maxHp - viewOpp.hp * trueOpp.maxHp) * 100;
    if (!(viewOpp.maxHp > 0 && apart <= trueOpp.maxHp * viewOpp.maxHp)) {
      const truePct = (100 * trueOpp.hp) / trueOpp.maxHp;
      const viewPct = (100 * viewOpp.hp) / viewOpp.maxHp;
      fail('oppHp', `opp hp% tracker ${viewPct.toFixed(1)} truth ${truePct.toFixed(1)}`);
    }
  }

  // 3. Status.
  bothSides('status', (side, tracked, actual) =>
    tracked.status === actual.status ? null : `${side} status tracker '${tracked.status}' truth '${actual.status}'`,
  );

  // 4. Boosts.
  bothSides('boosts', (side, tracked, actual) =>
    STAGES.every((stage) => tracked.boosts[stage] === actual.boosts[stage])
      ? null
      : `${side} boosts tracker ${boostText(tracked.boosts)} truth ${boostText(actual.boosts)}`,
  );

  // 5. Weather ids match exactly.
  const trueWeather = truth.weather?.id ?? null;
  if (view.weather !== trueWeather) {
    fail('weather', `weather tracker ${view.weather ?? 'none'} truth ${trueWeather ?? 'none'}`);
  }

  // 6. Hazards. Own keys only, so a prototype cannot supply one.
  const hazardProblems: string[] = [];
  for (const side of [own, opp]) {
    const tracked = HAZARD_IDS.filter((id) => view.sides[side].conditions.includes(id));
    const actual = HAZARD_IDS.filter((id) => Object.hasOwn(truth.sides[side].conditions, id));
    if (tracked.join(',') !== actual.join(',')) {
      hazardProblems.push(`${side} hazards tracker ${tracked.join(',') || 'none'} truth ${actual.join(',') || 'none'}`);
    }
  }
  if (hazardProblems.length > 0) fail('hazards', hazardProblems.join('; '));

  // 7. Revealed opposing moves are a subset of the real ones, unless Transform or Mimic can explain them.
  // With an Illusion user on the opposing team the stream does not say which Pokémon used a move, so
  // the moves are then held against the whole team (the owner's ruling of 2026-12-02, decision 0009).
  if (!viewOpp) fail('movesSubset', missing(opp));
  else if (!trueOpp.transformed && !Object.hasOwn(trueOpp.volatiles, 'mimic')) {
    const teamLevel = hasIllusionUser(truth, opp);
    const holders = teamLevel ? truth.sides[opp].team : [trueOpp];
    const known = new Set(holders.flatMap((pokemon) => pokemon.moves.map((move) => move.id)));
    const extra = viewOpp.moves.filter((id) => !known.has(id));
    if (extra.length > 0) {
      const where = teamLevel ? `the moves of ${opp}'s team` : 'truth';
      fail('movesSubset', `${opp} moves tracker ${extra.join(',')} not in ${where} ${[...known].join(',')}`);
    }
  }

  return out;
}

/**
 * Whether `side`'s team has a Pokémon whose own ability is Illusion. The base ability is read, because
 * a Pokémon that lost Illusion to Mummy has still used moves under another Pokémon's name.
 */
export function hasIllusionUser(truth: BattleTruth, side: SideId): boolean {
  return truth.sides[side].team.some((pokemon) => pokemon.baseAbility === 'illusion');
}
