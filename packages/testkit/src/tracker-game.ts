import { mulberry32 } from '@battlelens/core';
import type { FormatId, SideId } from '@battlelens/core';
import { create, playerLogOf, statusOf, step, truthOf } from '@battlelens/sim-adapter';
import type { BattleTruth, PokemonTruth } from '@battlelens/sim-adapter';
import { createTracker, feed, viewOf } from '@battlelens/tracker';
import type { TrackedBattle } from '@battlelens/tracker';
import { seed4 } from './random.js';
import { randomActions } from './playout.js';
import {
  EMPTY_TURN_HISTORY,
  HAZARD_IDS,
  TRACKER_CHECKS,
  extendTurnHistory,
  hasIllusionUser,
  trackerMismatches,
} from './tracker-check.js';
import type { HistoryPoint, TrackerCheck, TrackerMismatch, TruthHistory, TurnHistory } from './tracker-check.js';

export interface TrackerGameOptions {
  readonly format: FormatId;
  /** Packed teams. */
  readonly teams: Readonly<Record<SideId, string>>;
  /** Seeds both the battle and the choice of actions, as in randomPlayout. */
  readonly seedNumber: number;
  /** The side whose protocol stream the tracker is fed, and whose HP it must therefore know exactly. */
  readonly own: SideId;
  /**
   * Feeds the tracker this side's stream instead of `own`'s while still comparing it as `own`. It is
   * for the test that shows the driver records a mismatch; nothing else sets it.
   */
  readonly feedFrom?: SideId;
  /** The game stops, not ended, once the battle reaches this turn. Default 300. */
  readonly maxTurns?: number;
}

export interface TrackerGameMismatch extends TrackerMismatch {
  readonly turn: number;
  /** How many decisions had been made when the position was compared. */
  readonly decision: number;
}

export interface TrackerGameRecord {
  readonly ended: boolean;
  readonly turns: number;
  readonly decisions: number;
  /** Protocol lines fed to the tracker. */
  readonly lines: number;
  /** Decision points at which the tracker was compared with the truth. */
  readonly compared: number;
  readonly mismatches: readonly TrackerGameMismatch[];
  /** For each check, the compared decision points at which there was something for it to get wrong. */
  readonly exercised: Readonly<Record<TrackerCheck, number>>;
  /**
   * Compared decision points at which the opposing team had an Illusion user, so that the move check
   * was made against the whole opposing team.
   */
  readonly teamLevelMoves: number;
}

export interface TrackerGameResult {
  readonly record: TrackerGameRecord;
  /** Everything that went wrong. A caller asserts this is empty; the driver never hides a failure. */
  readonly errors: readonly Error[];
}

const belowFull = (pokemon: PokemonTruth): boolean => pokemon.hp < pokemon.maxHp;
const boosted = (pokemon: PokemonTruth): boolean => Object.values(pokemon.boosts).some((stage) => stage !== 0);

/**
 * Which checks had something to get wrong at a compared position. Most are read from the truth; the ones
 * about what the stream has shown (moves, team, item, ability, move uses) are read from the view.
 */
function exercisedAt(truth: BattleTruth, view: TrackedBattle, own: SideId): Record<TrackerCheck, boolean> {
  const opp: SideId = own === 'p1' ? 'p2' : 'p1';
  const actives = [truth.sides[own].active, truth.sides[opp].active].filter((p): p is PokemonTruth => p !== null);
  const tracked = [...view.sides[own].team, ...view.sides[opp].team];
  const truthMons = [...truth.sides[own].team, ...truth.sides[opp].team];
  return {
    team: view.sides[own].team.length >= 2 || view.sides[opp].team.length >= 2,
    counts: truthMons.some((p) => p.fainted),
    level: true,
    gender: tracked.some((p) => p.gender === 'M' || p.gender === 'F'),
    lastItem: tracked.some((p) => p.lastItem !== ''),
    ateBerry: tracked.some((p) => p.ateBerry),
    transformedInto: tracked.some((p) => p.transformedInto !== null),
    fainted: truthMons.some((p) => p.fainted),
    item: tracked.some((p) => p.item.state !== 'unseen'),
    ability: tracked.some((p) => p.ability !== null),
    teraType: truthMons.some((p) => p.terastallized !== null),
    moveUses: tracked.some((p) => Object.values(p.moveUses).some((count) => count > 0)),
    ownHp: truth.sides[own].active !== null && belowFull(truth.sides[own].active),
    oppHp: truth.sides[opp].active !== null && belowFull(truth.sides[opp].active),
    status: actives.some((p) => p.status !== ''),
    boosts: actives.some(boosted),
    weather: truth.weather !== null,
    hazards: [own, opp].some((side) => HAZARD_IDS.some((id) => Object.hasOwn(truth.sides[side].conditions, id))),
    movesSubset: false, // set from the view by the caller
    // A Pokémon came in after the leads (an arrival in turn 1 or later).
    entered: [view.sides[own].active, view.sides[opp].active].some((p) => p?.enteredTurn != null && p.enteredTurn >= 1),
    statusBegan: actives.some((p) => p.status === 'slp' || p.status === 'tox'),
    effects: [view.sides[own].active, view.sides[opp].active].some((p) => (p?.effects.length ?? 0) > 0),
    conditionStates: [own, opp].some((side) => Object.keys(truth.sides[side].conditions).length > 0),
    terrain: truth.terrain !== null,
    fieldEffects: Object.keys(truth.field).length > 0,
    weatherBegan: truth.weather !== null,
    teraUsed: truthMons.some((p) => p.terastallized !== null || p.canTerastallize === null),
  };
}

/**
 * Plays one game with seeded random actions for both sides and feeds the tracker only `own`'s protocol
 * stream. At every decision point it compares the tracker with the truth. A mismatch is recorded and the
 * game goes on; anything thrown ends the game and goes into `errors`. The lines already fed must not
 * change (the simulator can rewrite a line of an earlier turn, see `playerLogOf`); a change is an error.
 */
export function runTrackerGame(options: TrackerGameOptions): TrackerGameResult {
  const maxTurns = options.maxTurns ?? 300;
  const { own } = options;
  const errors: Error[] = [];
  const mismatches: TrackerGameMismatch[] = [];
  const exercised: Record<TrackerCheck, number> = Object.fromEntries(TRACKER_CHECKS.map((c) => [c, 0])) as Record<
    TrackerCheck,
    number
  >;
  let ended = false;
  let turns = 0;
  let decisions = 0;
  let compared = 0;
  let teamLevelMoves = 0;
  let history: TruthHistory | undefined;
  let firstSpecies: TruthHistory['firstSpecies'] | undefined;
  let turnHistory: TurnHistory = EMPTY_TURN_HISTORY;
  let previousPoint: HistoryPoint | null = null;
  const opp: SideId = own === 'p1' ? 'p2' : 'p1';
  const fed: string[] = [];
  try {
    const battle = create({ format: options.format, seed: seed4(options.seedNumber), teams: options.teams });
    const random = mulberry32(options.seedNumber * 31 + 7);
    const tracker = createTracker();

    // The driver relies on the player log only growing, so a log that changes is an error, not a resync.
    const feedNew = (): void => {
      const log = playerLogOf(battle, options.feedFrom ?? own);
      if (log.length < fed.length) throw new Error(`the player log changed at line ${log.length}`);
      for (let i = 0; i < fed.length; i++) {
        if (log[i] !== fed[i]) throw new Error(`the player log changed at line ${i}`);
      }
      const fresh = log.slice(fed.length);
      if (fresh.length === 0) return;
      feed(tracker, fresh);
      fed.push(...fresh);
    };

    const compare = (): void => {
      const view = viewOf(tracker);
      const truth = truthOf(battle);
      // The species of every Pokémon of both sides, taken once, at the first decision point with both actives.
      if (history === undefined && truth.sides[own].active && truth.sides[opp].active) {
        const speciesOf = (side: SideId): Record<string, string> =>
          // A Pokémon already transformed (Imposter on a lead) has the target's species: none is recorded.
          Object.fromEntries(
            truth.sides[side].team.filter((pokemon) => !pokemon.transformed).map((pokemon) => [pokemon.name, pokemon.species]),
          );
        firstSpecies = { p1: speciesOf('p1'), p2: speciesOf('p2') };
      }
      // The turns things began, read at every decision point (this runs once before every step, forced
      // switches included), dated to the turn at the point before; see `extendTurnHistory`.
      const point = { truth, turn: turns };
      turnHistory = extendTurnHistory(turnHistory, previousPoint, point);
      previousPoint = point;
      if (firstSpecies !== undefined) history = { firstSpecies, ...turnHistory };
      const found = trackerMismatches(view, truth, own, history);
      if (found === null) return;
      compared++;
      for (const mismatch of found) mismatches.push({ ...mismatch, turn: turns, decision: decisions });
      const at = exercisedAt(truth, view, own);
      // movesSubset reads the view: the opposing active has at least one revealed move to check.
      at.movesSubset = (view.sides[opp].active?.moves.length ?? 0) > 0;
      for (const check of TRACKER_CHECKS) if (at[check]) exercised[check]++;
      if (hasIllusionUser(truth, opp)) teamLevelMoves++;
    };

    let status = statusOf(battle);
    ended = status.ended;
    turns = status.turn;
    feedNew();
    while (!status.ended && status.turn < maxTurns) {
      compare();
      step(battle, randomActions(battle, random));
      decisions++;
      status = statusOf(battle);
      ended = status.ended;
      turns = status.turn;
      feedNew();
    }
    // A game stopped by maxTurns is at a decision point too, and that position is compared as well.
    if (!status.ended) compare();
  } catch (error) {
    errors.push(error instanceof Error ? error : new Error(String(error)));
  }
  const record = { ended, turns, decisions, lines: fed.length, compared, mismatches, exercised, teamLevelMoves };
  return { record, errors };
}
