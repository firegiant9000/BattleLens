import type { SideId } from '@battlelens/core';
import type { BattleTruth, EffectTruth, PokemonTruth } from '@battlelens/sim-adapter';
import type { TrackedBattle, TrackedPokemon } from '@battlelens/tracker';
import { teraUsedBy } from './describe-truth.js';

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
  'entered',
  'statusBegan',
  'effects',
  'conditionStates',
  'terrain',
  'fieldEffects',
  'weatherBegan',
  'teraUsed',
  'gender',
  'lastItem',
  'ateBerry',
  'transformedInto',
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

type BySide<T> = Readonly<Record<SideId, Readonly<Record<string, T>>>>;

/**
 * The turns at which things began, derived from the truths of successive decision points: something present
 * now and absent at the decision point before began in the turn that point was at (0 for anything present
 * at the first point), which is the turn the client was at for every line fed between the two.
 */
export interface TurnHistory {
  /** By side, then by name: the turn that Pokémon last came in. */
  readonly entered: BySide<number>;
  /** By side, then by name, for slp and tox: the turn the status began. */
  readonly statusBegan: BySide<number>;
  /** By side, then by the simulator's volatile id: the turn that effect on the active Pokémon began (or restarted). */
  readonly effectsBegan: BySide<number>;
  /** By side, then by id: the turn the condition began. More layers do not restart it. */
  readonly conditionsBegan: BySide<number>;
  /** Weather, terrain and field effects, by id. */
  readonly fieldBegan: Readonly<Record<string, number>>;
}

/**
 * What the driver has seen of the truth since the battle began. A check that needs it is skipped without it.
 * The turn fields are all required: a partial history must not silently skip a check (hand-built ones
 * spread `EMPTY_TURN_HISTORY`).
 */
export interface TruthHistory extends TurnHistory {
  /** By side, then by a Pokémon's name: the species truth gave it at the first decision point. */
  readonly firstSpecies: Readonly<Record<SideId, Readonly<Record<string, string>>>>;
}

/** A decision point: the truth read there and the battle's turn number at it. */
export interface HistoryPoint {
  readonly truth: BattleTruth;
  readonly turn: number;
}

/** A history before any decision point. */
export const EMPTY_TURN_HISTORY: TurnHistory = {
  entered: { p1: {}, p2: {} },
  statusBegan: { p1: {}, p2: {} },
  effectsBegan: { p1: {}, p2: {} },
  conditionsBegan: { p1: {}, p2: {} },
  fieldBegan: {},
};

const TURN_STATUSES: ReadonlySet<string> = new Set(['slp', 'tox']);

/**
 * Whether an effect started again between two points. The simulator numbers each start (`order`), so a
 * different number is a restart; where either point has no number (weather, terrain and field effects are
 * not numbered) a `duration` that grew is the fallback, which cannot see a restart that leaves it no longer.
 */
// Known gaps: a Baton Pass re-numbers the volatiles it passes and leaves no marker, so they are dated to the
// switch turn (not in the random battle sets); weather, terrain and field effects are never numbered, so a
// restart within one gap that does not grow the duration is not seen.
const restarted = (was: EffectTruth, now: EffectTruth): boolean => {
  if (was.order !== undefined && now.order !== undefined) return was.order !== now.order;
  return was.duration !== undefined && now.duration !== undefined && now.duration > was.duration;
};
const ownKey = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * Extends `before` by the decision point `now`, `previous` being the point before it (`null` at the first).
 * Whatever is new, or restarted (an effect or field effect whose `duration` grew), is dated to the turn at
 * `previous`; what is still there keeps its date and what is gone is dropped. Pure.
 */
export function extendTurnHistory(before: TurnHistory, previous: HistoryPoint | null, now: HistoryPoint): TurnHistory {
  const since = previous === null ? 0 : previous.turn;
  const sides: Record<SideId, {
    entered: Record<string, number>;
    statusBegan: Record<string, number>;
    effectsBegan: Record<string, number>;
    conditionsBegan: Record<string, number>;
  }> = {
    p1: { entered: {}, statusBegan: {}, effectsBegan: {}, conditionsBegan: {} },
    p2: { entered: {}, statusBegan: {}, effectsBegan: {}, conditionsBegan: {} },
  };
  for (const side of ['p1', 'p2'] as const) {
    const truth = now.truth.sides[side];
    const was = previous?.truth.sides[side];
    const out = sides[side];
    Object.assign(out.entered, before.entered[side]);
    const active = truth.active;
    const wasActive = was?.active ?? null;
    // A Pokémon that left and came in again inside one gap (a switch and then a drag, say) is the same active
    // at both points; the simulator's count of its switch-ins (never reset) is then larger.
    const cameAgain = wasActive !== null && active !== null && active.switchIns > wasActive.switchIns;
    if (active && (previous === null || wasActive?.name !== active.name || cameAgain)) out.entered[active.name] = since;

    for (const pokemon of truth.team) {
      if (!TURN_STATUSES.has(pokemon.status)) continue;
      const wasMon = was?.team.find((candidate) => candidate.name === pokemon.name);
      const fresh =
        previous === null ||
        wasMon?.status !== pokemon.status ||
        (wasMon.statusOrder !== undefined && pokemon.statusOrder !== undefined && wasMon.statusOrder !== pokemon.statusOrder);
      out.statusBegan[pokemon.name] =
        fresh ? since : (ownKey(before.statusBegan[side], pokemon.name) ?? since);
    }

    if (active) {
      const same = wasActive?.name === active.name;
      for (const [id, volatile] of Object.entries(active.volatiles)) {
        const wasVolatile = same && wasActive ? ownKey(wasActive.volatiles, id) : undefined;
        const fresh = previous === null || wasVolatile === undefined || restarted(wasVolatile, volatile);
        out.effectsBegan[id] = fresh ? since : (ownKey(before.effectsBegan[side], id) ?? since);
      }
    }

    for (const id of Object.keys(truth.conditions)) {
      const wasCondition = was ? ownKey(was.conditions, id) : undefined;
      const fresh = previous === null || wasCondition === undefined || restarted(wasCondition, truth.conditions[id]!);
      // Court Change moves the states to the other side with their numbers, so a condition new on this side
      // whose number the other side held at the point before keeps that side's date (also when both sides held the
      // condition and swapped).
      const other: SideId = side === 'p1' ? 'p2' : 'p1';
      const wasOther = previous ? ownKey(previous.truth.sides[other].conditions, id) : undefined;
      const moved = wasOther?.order !== undefined && wasOther.order === truth.conditions[id]?.order;
      out.conditionsBegan[id] = moved
        ? (ownKey(before.conditionsBegan[other], id) ?? since)
        : fresh
          ? since
          : (ownKey(before.conditionsBegan[side], id) ?? since);
    }
  }

  const fieldBegan: Record<string, number> = {};
  const wasField = (id: string): EffectTruth | undefined => {
    const truth = previous?.truth;
    if (!truth) return undefined;
    if (truth.weather?.id === id) return truth.weather;
    if (truth.terrain?.id === id) return truth.terrain;
    return ownKey(truth.field, id);
  };
  const nowField: [string, EffectTruth][] = [
    ...(now.truth.weather ? [[now.truth.weather.id, now.truth.weather] as [string, EffectTruth]] : []),
    ...(now.truth.terrain ? [[now.truth.terrain.id, now.truth.terrain] as [string, EffectTruth]] : []),
    ...Object.entries(now.truth.field),
  ];
  for (const [id, effect] of nowField) {
    const was = wasField(id);
    fieldBegan[id] =
      previous === null || was === undefined || restarted(was, effect)
        ? since
        : (ownKey(before.fieldBegan, id) ?? since);
  }
  return {
    entered: { p1: sides.p1.entered, p2: sides.p2.entered },
    statusBegan: { p1: sides.p1.statusBegan, p2: sides.p2.statusBegan },
    effectsBegan: { p1: sides.p1.effectsBegan, p2: sides.p2.effectsBegan },
    conditionsBegan: { p1: sides.p1.conditionsBegan, p2: sides.p2.conditionsBegan },
    fieldBegan,
  };
}

/** The volatiles the simulator keeps for the protecting moves, which all show to the client as `-singleturn … Protect`. */
export const PROTECT_FAMILY: readonly string[] = [
  'protect',
  'spikyshield',
  'kingsshield',
  'banefulbunker',
  'obstruct',
  'silktrap',
  'burningbulwark',
];

/**
 * The simulator's volatile id for each effect id the tracker holds (the protocol's id, lower-cased, with
 * Stockpile, Perish Song and the two paradox abilities as one id each). A string row says the simulator
 * keeps a volatile of that id, which the `effects` check looks for. A `null` row says it keeps none, so the
 * effect is not compared (the cause is on the row). An effect with no row fails the check: the table is
 * extended from the games, not guessed. Every string row was read from the simulator's move and condition
 * data, the first seventeen from the survey of the client against the simulator.
 */
export const EFFECT_IDS: Readonly<Record<string, string | null>> = {
  // The survey's ids: the same id on both sides.
  taunt: 'taunt',
  substitute: 'substitute',
  leechseed: 'leechseed',
  encore: 'encore',
  disable: 'disable',
  confusion: 'confusion',
  healblock: 'healblock',
  yawn: 'yawn',
  magnetrise: 'magnetrise',
  charge: 'charge',
  throatchop: 'throatchop',
  flashfire: 'flashfire',
  protosynthesis: 'protosynthesis',
  quarkdrive: 'quarkdrive',
  noretreat: 'noretreat',
  glaiverush: 'glaiverush',
  mustrecharge: 'mustrecharge',
  // Gen 9 volatiles confirmed in the simulator's `volatileStatus` values or condition data.
  perishsong: 'perishsong',
  stockpile: 'stockpile',
  aquaring: 'aquaring',
  ingrain: 'ingrain',
  focusenergy: 'focusenergy',
  curse: 'curse',
  nightmare: 'nightmare',
  torment: 'torment',
  attract: 'attract',
  saltcure: 'saltcure',
  smackdown: 'smackdown',
  embargo: 'embargo',
  minimize: 'minimize',
  tarshot: 'tarshot',
  syrupbomb: 'syrupbomb',
  laserfocus: 'laserfocus',
  imprison: 'imprison',
  foresight: 'foresight',
  miracleeye: 'miracleeye',
  octolock: 'octolock',
  powder: 'powder',
  telekinesis: 'telekinesis',
  gastroacid: 'gastroacid',
  electrify: 'electrify',
  destinybond: 'destinybond',
  partiallytrapped: 'partiallytrapped',
  // Trapped by Mean Look, Block, Spider Web, Anchor Shot, Jaw Lock and the like: the client's `|-activate|…|trapped` and the
  // simulator's `trapped` condition (data/conditions.ts), seen in random battle, game 485 (own p2).
  trapped: 'trapped',
  // The client names a partial trap by its move (`|-activate|…|move: Magma Storm`); the simulator keeps one
  // volatile, `partiallytrapped`, for all ten (each move's `volatileStatus` in its move data).
  bind: 'partiallytrapped',
  wrap: 'partiallytrapped',
  firespin: 'partiallytrapped',
  whirlpool: 'partiallytrapped',
  sandtomb: 'partiallytrapped',
  clamp: 'partiallytrapped',
  infestation: 'partiallytrapped',
  magmastorm: 'partiallytrapped',
  snaptrap: 'partiallytrapped',
  thundercage: 'partiallytrapped',
  // One-turn effects the client files from `|-singleturn|` lines: each move's `volatileStatus` in its move data
  // (Protect, Roost), a condition of one turn.
  protect: 'protect', // also any of PROTECT_FAMILY: the other protecting moves write `-singleturn … Protect` too
  roost: 'roost',
  maxguard: 'maxguard',
  endure: 'endure',
  followme: 'followme',
  ragepowder: 'ragepowder',
  spotlight: 'spotlight',
  helpinghand: 'helpinghand',
  magiccoat: 'magiccoat',
  snatch: 'snatch',
  grudge: 'grudge',
  rage: 'rage',
  beakblast: 'beakblast',
  focuspunch: 'focuspunch',
  shelltrap: 'shelltrap',
  // Side conditions in the simulator (the move's `sideCondition`), which the client files as a volatile.
  craftyshield: null,
  matblock: null,
  quickguard: null,
  wideguard: null,
  instruct: null, // the simulator writes `-singleturn` for Instruct and adds no volatile
  // The effects the tracker takes from `-activate` lines (the client holds no volatile for them).
  gmaxcentiferno: 'partiallytrapped',
  gmaxsandblast: 'partiallytrapped',
  // Client-only: the client keeps an entry for these and the simulator keeps no volatile.
  typechange: null, // a type change is held in the Pokémon's types
  typeadd: null, // an added type (Forest's Curse, Trick-or-Treat) is held in the Pokémon's types
  formechange: null, // a forme change is held in the species
  itemremoved: null, // the client's mark for an item knocked off; the simulator empties the item
  airballoon: null, // the client's marker for the item
  slowstart: null, // the simulator keeps Slow Start in the ability's state, not in volatiles
  fallen1: null, // Supreme Overlord counts are kept in the ability's state
  fallen2: null,
  fallen3: null,
  fallen4: null,
  fallen5: null,
};

/**
 * Compares what a tracker fed `own`'s protocol stream holds with ground truth.
 * Returns `null` when the position is not compared: in the truth, a side has no active Pokémon or an
 * active Pokémon has 0 HP. Otherwise returns one entry per failed check, in TRACKER_CHECKS order;
 * an empty array means all twenty-seven hold (the turn checks, 16 to 22, need the matching `history` field). A tracked Pokémon is matched to the truth's Pokémon of the same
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

  // 9. Counts: the team size, the number fainted, and the faints in all.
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
    // Every faint prints one `|faint|` line, an Illusion user's too, so the count of them is exact (T01-5).
    if (tracked.totalFainted !== truth.sides[side].totalFainted) {
      countProblems.push(`${side} totalFainted tracker ${tracked.totalFainted} truth ${truth.sides[side].totalFainted}`);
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

  // 16. The turn each active Pokémon last came in. The history is keyed by the truth's name, so the entry of
  // an Illusion user's disguise is held to the arrival of the real Pokémon.
  const enteredBegan = history?.entered;
  if (enteredBegan) {
    bothSides('entered', (side, tracked, actual) => {
      const expected = ownKey(enteredBegan[side], actual.name) ?? null;
      return tracked.enteredTurn === expected ? null : `${side} ${actual.name} entered tracker ${tracked.enteredTurn ?? 'none'} truth ${expected ?? 'none'}`;
    });
  }

  // 17. The turn a sleep or bad poison began. Held like the other state: the entry may carry the date of an
  // Illusion user of its side (see `eachTracked`).
  const statusDates = history?.statusBegan;
  if (statusDates) {
    eachTracked('statusBegan', (side, tracked, _actual, holders) => {
      const expected = holders.map((h) => (TURN_STATUSES.has(h.status) ? (ownKey(statusDates[side], h.name) ?? null) : null));
      return expected.includes(tracked.statusBegan)
        ? null
        : `statusBegan tracker ${tracked.statusBegan ?? 'none'} truth ${expected.map((e) => e ?? 'none').join('/')}`;
    });
  }

  // 18. The effects on the active Pokémon: each is in the truth under the id the table gives it, with the
  // same move where the truth has one, and began when the history says. A tracked effect with no row fails.
  const effectDates = history?.effectsBegan;
  // A side whose tracker has no active Pokémon has none to compare; `team` reports that.
  const effectProblems: string[] = [];
  for (const [side, tracked, actual] of [
    [own, viewOwn, trueOwn],
    [opp, viewOpp, trueOpp],
  ] as const) {
    if (!tracked) continue;
    const problems: string[] = [];
    for (const effect of tracked.effects) {
      if (!Object.hasOwn(EFFECT_IDS, effect.id)) {
        problems.push(`${effect.id} has no row in EFFECT_IDS`);
        continue;
      }
      let simId = EFFECT_IDS[effect.id];
      if (simId === null || simId === undefined) continue;
      // Every protecting move writes `-singleturn … Protect`; the simulator keeps the move's own volatile.
      if (simId === 'protect') simId = PROTECT_FAMILY.find((id) => ownKey(actual.volatiles, id) !== undefined) ?? simId;
      const volatile = ownKey(actual.volatiles, simId);
      if (volatile === undefined) {
        problems.push(`${effect.id} not in truth's volatiles (${Object.keys(actual.volatiles).join(',') || 'none'})`);
        continue;
      }
      if (volatile.move !== undefined && volatile.move !== effect.move) {
        problems.push(`${effect.id} move tracker ${effect.move ?? 'none'} truth ${volatile.move}`);
      }
      if (volatile.source !== undefined && effect.id !== simId && volatile.source !== effect.id) {
        problems.push(`${effect.id} source tracker ${effect.id} truth ${volatile.source}`);
      }
      const expected = effectDates ? ownKey(effectDates[side], simId) : undefined;
      if (effectDates && expected !== effect.began) {
        problems.push(`${effect.id} began tracker ${effect.began} truth ${expected ?? 'none'}`);
      }
    }
    // The other way: a volatile in the truth that some row targets must be tracked under a row that targets it.
    const trackedTargets = new Set<string>(tracked.effects.map((effect) => EFFECT_IDS[effect.id]).filter((id) => typeof id === 'string'));
    const rowTargets = new Set<string>(Object.values(EFFECT_IDS).filter((id): id is string => typeof id === 'string'));
    if (trackedTargets.has('protect')) for (const id of PROTECT_FAMILY) trackedTargets.add(id);
    for (const id of PROTECT_FAMILY) rowTargets.add(id);
    for (const simId of Object.keys(actual.volatiles)) {
      if (rowTargets.has(simId) && !trackedTargets.has(simId)) problems.push(`${simId} in truth's volatiles, not tracked`);
    }
    if (problems.length > 0) effectProblems.push(`${side} effects ${problems.join(', ')}`);
  }
  if (effectProblems.length > 0) fail('effects', effectProblems.join('; '));

  // 19. The side conditions with their layers and the turn the first layer began.
  const conditionDates = history?.conditionsBegan;
  const conditionProblems: string[] = [];
  for (const side of [own, opp]) {
    const trueConditions = truth.sides[side].conditions;
    const states = view.sides[side].conditionStates;
    const trackedIds = states.map((state) => state.id).sort();
    const trueIds = Object.keys(trueConditions).sort();
    if (trackedIds.join(',') !== trueIds.join(',')) {
      conditionProblems.push(`${side} conditions tracker ${trackedIds.join(',') || 'none'} truth ${trueIds.join(',') || 'none'}`);
      continue;
    }
    for (const state of states) {
      const layers = ownKey(trueConditions, state.id)?.layers ?? 1;
      if (state.layers !== layers) conditionProblems.push(`${side} ${state.id} layers tracker ${state.layers} truth ${layers}`);
      const expected = conditionDates ? ownKey(conditionDates[side], state.id) : undefined;
      if (conditionDates && state.began !== expected) {
        conditionProblems.push(`${side} ${state.id} began tracker ${state.began} truth ${expected ?? 'none'}`);
      }
    }
  }
  if (conditionProblems.length > 0) fail('conditionStates', conditionProblems.join('; '));

  // 20. The terrain.
  const fieldDates = history?.fieldBegan;
  const trueTerrain = truth.terrain?.id ?? null;
  const viewTerrain = view.terrain;
  if ((viewTerrain?.id ?? null) !== trueTerrain) {
    fail('terrain', `terrain tracker ${viewTerrain?.id ?? 'none'} truth ${trueTerrain ?? 'none'}`);
  } else if (viewTerrain && fieldDates && viewTerrain.began !== ownKey(fieldDates, viewTerrain.id)) {
    fail('terrain', `terrain ${viewTerrain.id} began tracker ${viewTerrain.began} truth ${ownKey(fieldDates, viewTerrain.id) ?? 'none'}`);
  }

  // 21. The field effects.
  const trackedField = view.fieldEffects.map((effect) => effect.id).sort();
  const trueField = Object.keys(truth.field).sort();
  if (trackedField.join(',') !== trueField.join(',')) {
    fail('fieldEffects', `field effects tracker ${trackedField.join(',') || 'none'} truth ${trueField.join(',') || 'none'}`);
  } else if (fieldDates) {
    const late = view.fieldEffects.filter((effect) => effect.began !== ownKey(fieldDates, effect.id));
    if (late.length > 0) {
      fail('fieldEffects', late.map((effect) => `${effect.id} began tracker ${effect.began} truth ${ownKey(fieldDates, effect.id) ?? 'none'}`).join('; '));
    }
  }

  // 22. The turn the weather began.
  if (fieldDates) {
    const expected = truth.weather ? (ownKey(fieldDates, truth.weather.id) ?? null) : null;
    if (view.weatherBegan !== expected) {
      fail('weatherBegan', `weather began tracker ${view.weatherBegan ?? 'none'} truth ${expected ?? 'none'}`);
    }
  }

  // 23. Whether each side has used its Tera: from the truth, a side has when a Pokémon of it is terastallized or
  // its `canTerastallize` is null while its set names a Tera type (a Tera user that fainted loses `terastallized`).
  // Named exception: outside a random battle a null `canTerastallize` also means a mega stone or Z-Crystal holder (or a
  // format of another generation), so truth cannot say a Tera user fainted; there only a terastallized Pokémon the
  // tracker does not count is a mismatch.
  const teraProblems: string[] = [];
  const randomFormat = String(truth.format).includes('random');
  for (const side of [own, opp]) {
    const tracked = view.sides[side].teraUsed;
    const actual = randomFormat ? teraUsedBy(truth.sides[side]) : truth.sides[side].team.some((pokemon) => pokemon.terastallized !== null);
    const wrong = randomFormat ? tracked !== actual : actual && !tracked;
    if (wrong) teraProblems.push(`${side} teraUsed tracker ${tracked} truth ${actual}`);
  }
  if (teraProblems.length > 0) fail('teraUsed', teraProblems.join('; '));

  // 24. Gender: `M`, `F` or empty (genderless), as the switch line's details gave it and as the truth holds it.
  // Named exception: an entry an Illusion user is shown under takes the gender the disguise's details gave, so it may
  // match any holder (see `eachTracked`).
  eachTracked('gender', (_side, tracked, actual, holders) =>
    holders.some((holder) => holder.gender === tracked.gender)
      ? null
      : `gender tracker ${tracked.gender} truth ${actual.gender}`,
  );

  // 25. The item it last ate or used up. Named exception: an Illusion user's entry may match any holder.
  eachTracked('lastItem', (_side, tracked, actual, holders) =>
    holders.some((holder) => holder.lastItem === tracked.lastItem)
      ? null
      : `lastItem tracker ${tracked.lastItem} truth ${actual.lastItem}`,
  );

  // 26. Whether it has eaten a berry.
  eachTracked('ateBerry', (_side, tracked, actual, holders) =>
    holders.some((holder) => holder.ateBerry === tracked.ateBerry)
      ? null
      : `ateBerry tracker ${tracked.ateBerry} truth ${actual.ateBerry}`,
  );

  // 27. The forme it shows while transformed, or null.
  eachTracked('transformedInto', (_side, tracked, actual, holders) =>
    holders.some((holder) => holder.transformedInto === tracked.transformedInto)
      ? null
      : `transformedInto tracker ${tracked.transformedInto} truth ${actual.transformedInto}`,
  );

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
