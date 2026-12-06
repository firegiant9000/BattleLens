import type { SideId } from '@battlelens/core';
import type { BattleTruth, PokemonTruth } from '@battlelens/sim-adapter';
import type { TrackedBattle, TrackedPokemon } from '@battlelens/tracker';

export const TRACKER_CHECKS = [
  'ownHp',
  'oppHp',
  'status',
  'boosts',
  'weather',
  'hazards',
  'movesSubset',
  'team',
  'counts',
  'level',
  'fainted',
  'item',
  'ability',
  'teraType',
  'moveUses',
] as const;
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

/** What the driver has seen of the truth since the battle began. A check that needs it is skipped without it. */
export interface TruthHistory {
  /** By side, then by a Pokémon's name: the species truth gave it at the first decision point. */
  readonly firstSpecies: Readonly<Record<SideId, Readonly<Record<string, string>>>>;
}

/**
 * Compares what a tracker fed `own`'s protocol stream holds with ground truth.
 * Returns `null` when the position is not compared: in the truth, a side has no active Pokémon or an
 * active Pokémon has 0 HP. Otherwise returns one entry per failed check, in TRACKER_CHECKS order;
 * an empty array means all fifteen hold. A tracked Pokémon is matched to the truth's Pokémon of the same
 * side by `name`.
 */
export function trackerMismatches(
  view: TrackedBattle,
  truth: BattleTruth,
  own: SideId,
  history?: TruthHistory,
): TrackerMismatch[] | null {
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
  // Named exception: a Pokémon that is transformed or whose set lists Mimic is left out. Mimic adds no
  // volatile and the simulator restores the slot on switch-out, so after a Mimic that was used and then a
  // switch out and back in, the stream lists the copied move and truth no longer holds it.
  const teamLevel = hasIllusionUser(truth, opp);
  const holders = teamLevel ? truth.sides[opp].team : [trueOpp];
  if (!viewOpp) fail('movesSubset', missing(opp));
  else if (!holders.some((h) => h.transformed || mayHoldMimicked(h))) {
    const known = new Set(holders.flatMap((pokemon) => pokemon.moves.map((move) => move.id)));
    const extra = viewOpp.moves.filter((id) => !known.has(id));
    if (extra.length > 0) {
      const where = teamLevel ? `the moves of ${opp}'s team` : 'truth';
      fail('movesSubset', `${opp} moves tracker ${extra.join(',')} not in ${where} ${[...known].join(',')}`);
    }
  }

  // Checks 8 to 15 hold every tracked Pokémon of both sides against the truth's Pokémon of its name. A
  // tracked Pokémon with no such truth Pokémon fails `team` and is left out of the others.
  const matches = { p1: matchTeam(view.sides.p1.team, truth.sides.p1.team, history?.firstSpecies.p1), p2: matchTeam(view.sides.p2.team, truth.sides.p2.team, history?.firstSpecies.p2) };
  const eachTracked = (
    check: TrackerCheck,
    compare: (side: SideId, tracked: TrackedPokemon, actual: PokemonTruth, holders: readonly PokemonTruth[]) => string | null,
  ): void => {
    const problems: string[] = [];
    for (const side of [own, opp]) {
      // Named exception, cause: the stream puts an Illusion user's own events (its moves, item, ability, Tera
      // type, faint) under the name of the Pokémon it imitates (the owner's ruling of 2026-12-02, decision
      // 0009), on the own side's log too (seen in random battle, own side p2, seed 61117). So the only
      // Pokémon whose state can show on an entry other than its own is an Illusion user of that side: the
      // holders are the entry's own Pokémon first, then those users. The other Pokémon are not held.
      const users = illusionUsers(truth, side);
      for (const tracked of view.sides[side].team) {
        const actual = matches[side].get(tracked)?.actual;
        if (!actual) continue;
        const problem = compare(side, tracked, actual, [actual, ...users.filter((user) => user !== actual)]);
        if (problem !== null) problems.push(`${side} ${tracked.name} ${problem}`);
      }
    }
    if (problems.length > 0) fail(check, problems.join('; '));
  };

  // 8. The team: every tracked Pokémon is a real one, the active index names the true active, and
  // with a history each first forme is the one truth gave at the start.
  const teamProblems: string[] = [];
  for (const side of [own, opp]) {
    const tracked = view.sides[side];
    const trueTeam = truth.sides[side].team;
    for (const pokemon of tracked.team) {
      const match = matches[side].get(pokemon);
      if (!match) {
        teamProblems.push(`${side} tracked ${pokemon.name} has no truth Pokémon of that name`);
      } else if (history !== undefined) {
        const recorded = history.firstSpecies[side][match.actual.name];
        // Named exception: the history holds no species for a Pokémon that had already transformed when it
        // was taken (Ditto with Imposter on a lead), whose truth species is the target's, not its own.
        if (recorded !== undefined && !firstFormeMatches(pokemon.firstSpecies, recorded, match.preview)) {
          teamProblems.push(`${side} ${pokemon.name} firstSpecies tracker ${pokemon.firstSpecies} truth ${recorded}`);
        }
      }
    }
    const trackedActive = tracked.activeIndex === null ? undefined : tracked.team[tracked.activeIndex];
    // Named exception: while truth's active is an Illusion user the stream names the Pokémon it imitates,
    // so the tracked active need only be a Pokémon of that team. Any other active is held by name.
    const trueActive = truth.sides[side].active;
    if (!trackedActive) teamProblems.push(missing(side));
    else if (trueActive?.baseAbility === 'illusion') {
      if (!truth.sides[side].team.some((actual) => actual.name === trackedActive.name)) {
        teamProblems.push(`${side} active tracker ${trackedActive.name} is no Pokémon of the team`);
      }
    } else if (trackedActive.name !== truth.sides[side].active?.name) {
      teamProblems.push(`${side} active tracker ${trackedActive.name} truth ${truth.sides[side].active?.name ?? 'none'}`);
    }
  }
  if (teamProblems.length > 0) fail('team', teamProblems.join('; '));

  // 9. Counts: the team size and the number fainted.
  const countProblems: string[] = [];
  for (const side of [own, opp]) {
    const trueTeam = truth.sides[side].team;
    const trueFainted = trueTeam.filter((pokemon) => pokemon.fainted).length;
    const tracked = view.sides[side];
    if (tracked.size !== trueTeam.length) countProblems.push(`${side} size tracker ${tracked.size} truth ${trueTeam.length}`);
    // Named exception: an Illusion user that faints is shown as the Pokémon it imitated, whose entry the
    // tracker shares with the real one (one entry per name), so when both have fainted the tracker counts
    // one entry for two. The tracker may be below truth by one per fainted Illusion user, never above.
    const slack = illusionUsers(truth, side).filter((pokemon) => pokemon.fainted).length;
    if (tracked.faintedCount > trueFainted || trueFainted - tracked.faintedCount > slack) {
      countProblems.push(`${side} faintedCount tracker ${tracked.faintedCount} truth ${trueFainted}`);
    }
  }
  if (countProblems.length > 0) fail('counts', countProblems.join('; '));

  // 10. Level.
  eachTracked('level', (_side, tracked, actual) =>
    tracked.level === actual.level ? null : `level tracker ${tracked.level} truth ${actual.level}`,
  );

  // 11. Fainted.
  // Named exception: the faint of an Illusion user is shown under the name it imitates, so an entry the
  // tracker marks fainted while its Pokémon is alive passes only when an Illusion user of the side has fainted.
  eachTracked('fainted', (_side, tracked, actual, holders) =>
    actual.fainted === tracked.fainted ||
    (tracked.fainted && holders.slice(1).some((user) => user.fainted))
      ? null
      : `fainted tracker ${tracked.fainted} truth ${actual.fainted}`,
  );

  // 12. Item. A gone item is compared only when the stream named it.
  eachTracked('item', (_side, tracked, _actual, holders) => {
    const item = tracked.item;
    if (item.state === 'held' && !holders.some((h) => h.item === item.id)) {
      return `item tracker held ${item.id} truth ${holders.map((h) => h.item || 'none').join('/')}`;
    }
    if (item.state === 'gone' && item.id !== null && !holders.some((h) => h.item !== item.id)) {
      return `item tracker gone ${item.id} truth holds it`;
    }
    if (item.state !== 'unseen' && item.original && item.id !== null) {
      const id = item.id;
      if (!holders.some((h) => h.created.item === id)) {
        return `item tracker original ${id} truth created ${holders.map((h) => h.created.item || 'none').join('/')}`;
      }
    }
    return null;
  });

  // 13. Ability.
  eachTracked('ability', (_side, tracked, _actual, holders) => {
    const ability = tracked.ability;
    if (ability === null) return null;
    if (!holders.some((h) => abilityMatches(ability.id, h.ability))) {
      return `ability tracker ${ability.id} truth ${holders.map((h) => h.ability).join('/')}`;
    }
    // Named exception: a forme change (Mega Evolution, a Terastallized Ogerpon or Terapagos) gives the Pokémon
    // its forme's ability without that ability coming from elsewhere, so `original` is held against the
    // ability the set was created with or the one its forme has (`baseAbility`, which Mummy, Skill Swap
    // and the like leave alone).
    if (
      ability.original &&
      !holders.some((h) => abilityMatches(ability.id, h.created.ability) || abilityMatches(ability.id, h.baseAbility))
    ) {
      return `ability tracker original ${ability.id} truth created ${holders.map((h) => h.created.ability).join('/')} forme ${holders.map((h) => h.baseAbility).join('/')}`;
    }
    return null;
  });

  // 14. Tera type.
  // Named exception: the Tera type of an Illusion user is shown under the name it imitates. So an entry may
  // carry the type an Illusion user of the side has terastallized to, or (the user having fainted, which
  // clears its Tera type) the one its set was created with. A missed Tera is never excused.
  eachTracked('teraType', (_side, tracked, actual, holders) => {
    const type = tracked.teraType;
    const users = holders.slice(1);
    const excused =
      type !== null && users.some((user) => user.terastallized === type || (user.fainted && user.created.teraType === type));
    return actual.terastallized === type || excused
      ? null
      : `teraType tracker ${type ?? 'none'} truth ${actual.terastallized ?? 'none'}`;
  });

  // 15. Move uses: no move was shown used more often than the PP it spent. Named exceptions (cause: the
  // simulator rewrites a move slot for Mimic, which adds no volatile, and restores it on switch-out): a
  // transformed Pokémon, or one whose set lists Mimic and whose slots now differ from its set's, is left
  // out, and for a Pokémon whose set lists Mimic so is a move in neither its slots nor its set, which
  // Mimic copied earlier and truth no longer holds. Any other Pokémon is held to every move it lists.
  eachTracked('moveUses', (_side, tracked, _actual, holders) => {
    if (holders.some(slotsRewritten)) return null;
    // Named exception: a Leppa Berry that truth shows eaten (created with it, no longer holding it) restored
    // 10 PP of one move, which lowers the PP truth shows as spent, so the counts may exceed it by 10 in all.
    // Any other Pokémon is held to every count (a second berry, from Recycle or Harvest, is not allowed for).
    const ate = holders.some((h) => h.created.item === 'leppaberry' && h.item !== 'leppaberry');
    const mimickers = holders.filter(mayHoldMimicked);
    const over: string[] = [];
    let excess = 0;
    for (const [id, count] of Object.entries(tracked.moveUses)) {
      const known = holders.some((h) => h.created.moves.includes(id) || h.moves.some((move) => move.id === id));
      if (!known && mimickers.length > 0) continue;
      const spent = holders.reduce((total, h) => {
        const slot = h.moves.find((move) => move.id === id);
        return total + (slot ? slot.maxPp - slot.pp : 0);
      }, 0);
      if (count > spent) {
        over.push(`${id} ${count} > ${spent}`);
        excess += count - spent;
      }
    }
    if (ate && excess <= LEPPA_PP) return null;
    return over.length > 0 ? `moveUses tracker above PP spent: ${over.join(', ')}` : null;
  });

  return out;
}

/**
 * Named exception: the simulator announces As One (Glastrier, Spectrier) as the two abilities it is made
 * of, so the stream shows `asone`, `unnerve` and `chillingneigh` or `grimneigh` where truth has one id.
 */
const AS_ONE: Readonly<Record<string, readonly string[]>> = {
  asoneglastrier: ['asone', 'unnerve', 'chillingneigh'],
  asonespectrier: ['asone', 'unnerve', 'grimneigh'],
};
function abilityMatches(shown: string, truthId: string): boolean {
  return shown === truthId || (AS_ONE[truthId]?.includes(shown) ?? false);
}

/**
 * Named exception: the forme the first line shows for a Pokémon whose truth species at the first decision
 * point differs. The simulator's details hide Greninja-Bond and Rockruff-Dusk behind their base species
 * (`getUpdatedDetails`), and Terapagos is shown as Terapagos, then changes to Terapagos-Terastal on arrival.
 */
const FIRST_LINE_FORME: Readonly<Record<string, string>> = {
  'Greninja-Bond': 'Greninja',
  'Rockruff-Dusk': 'Rockruff',
  'Terapagos-Terastal': 'Terapagos',
};
const MINIOR_CORE = /^Minior-(Red|Orange|Yellow|Green|Blue|Indigo|Violet)$/;

/**
 * Whether the forme the stream first showed is the one truth gave at the start. Named exception, as above:
 * Minior-Meteor is shown as the colour of its core, which truth does not say.
 */
function firstFormeMatches(shown: string, recorded: string, preview: boolean): boolean {
  if (recorded === 'Minior-Meteor') return MINIOR_CORE.test(shown) || (preview && speciesMatches(shown, recorded));
  const expected = FIRST_LINE_FORME[recorded] ?? recorded;
  return preview ? speciesMatches(shown, expected) : shown === expected;
}

/** Whether its set lists Mimic, so that it may hold, or have held, a move it copied. */
function mayHoldMimicked(pokemon: PokemonTruth): boolean {
  return pokemon.created.moves.includes('mimic');
}

/**
 * Whether the Pokémon's current move slots are not the moves of its set: Transform, or Mimic, which
 * overwrites the slot with the copied move and adds no volatile (read from the simulator's `onHit`).
 * A Pokémon whose set lists no Mimic is never excluded by a difference between slots and set.
 */
function slotsRewritten(pokemon: PokemonTruth): boolean {
  if (pokemon.transformed) return true;
  if (!mayHoldMimicked(pokemon)) return false;
  const current = pokemon.moves.map((move) => move.id).sort().join(',');
  return current !== [...pokemon.created.moves].sort().join(',');
}

interface TeamMatch {
  readonly actual: PokemonTruth;
  /** The tracked Pokémon is a team-preview entry, matched by species because the stream gave no name. */
  readonly preview: boolean;
}

/** Whether a tracked species, which may end in the preview's wildcard (`Zamazenta-*`), names `species`. */
function speciesMatches(tracked: string, species: string): boolean {
  if (!tracked.endsWith('-*')) return tracked === species;
  const base = tracked.slice(0, -2);
  return species === base || species.startsWith(`${base}-`);
}

/**
 * Matches each tracked Pokémon to the truth's Pokémon of the same name. Named exception: a Pokémon that
 * only a `|poke|` line of team preview has shown is tracked under its species, the stream having given
 * no nickname and, for some, only `Species-*` for a forme chosen on arrival, so it can have no truth
 * Pokémon of its name. It is matched by species to a truth Pokémon that no name has matched, and
 * `firstSpecies` is then compared with the wildcard allowed.
 */
function matchTeam(
  tracked: readonly TrackedPokemon[],
  trueTeam: readonly PokemonTruth[],
  startSpecies: Readonly<Record<string, string>> | undefined,
): Map<TrackedPokemon, TeamMatch> {
  const out = new Map<TrackedPokemon, TeamMatch>();
  const claimed = new Set<PokemonTruth>();
  for (const pokemon of tracked) {
    const actual = trueTeam.find((candidate) => candidate.name === pokemon.name);
    if (actual) {
      out.set(pokemon, { actual, preview: false });
      claimed.add(actual);
    }
  }
  for (const pokemon of tracked) {
    // The client names an entry only a `|poke|` line showed by its species, so `name` is its `firstSpecies`
    // (`Zamazenta-*` too). Any other entry with no name match is a defect, not a preview entry.
    if (out.has(pokemon) || pokemon.name !== pokemon.firstSpecies) continue;
    const actual = trueTeam.find(
      (candidate) =>
        !claimed.has(candidate) && speciesMatches(pokemon.firstSpecies, startSpecies?.[candidate.name] ?? candidate.species),
    );
    if (actual) {
      out.set(pokemon, { actual, preview: true });
      claimed.add(actual);
    }
  }
  return out;
}

/** The PP one Leppa Berry restores. */
const LEPPA_PP = 10;

/** The Pokémon of `side`'s team whose own ability is Illusion; the base ability is read (see below). */
function illusionUsers(truth: BattleTruth, side: SideId): PokemonTruth[] {
  return truth.sides[side].team.filter((pokemon) => pokemon.baseAbility === 'illusion');
}

/**
 * Whether `side`'s team has a Pokémon whose own ability is Illusion. The base ability is read, because
 * a Pokémon that lost Illusion to Mummy has still used moves under another Pokémon's name.
 */
export function hasIllusionUser(truth: BattleTruth, side: SideId): boolean {
  return truth.sides[side].team.some((pokemon) => pokemon.baseAbility === 'illusion');
}
