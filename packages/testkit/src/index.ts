export { mulberry32 } from '@battlelens/core';
export { randomTeam, seed4 } from './random.js';
export { currentTier, tierSize } from './tier.js';
export type { Tier } from './tier.js';
export { FIXTURE_TEAM_IDS, fixtureTeam, loadFixtureTeams } from './fixtures.js';
export type { FixtureTeam, FixtureTeamId } from './fixtures.js';
export { differentialProblems, parseKnownMismatches, runDifferential, totalCounters } from './differential.js';
export type {
  DifferentialRecord,
  DifferentialResult,
  FormatCounters,
  KnownMismatch,
  Matchup,
  Mismatch,
  MismatchKind,
} from './differential.js';
export { randomActions, randomPlayout } from './playout.js';
export type { PlayoutOptions, PlayoutRecord, PlayoutResult } from './playout.js';
export { describeTruth } from './describe-truth.js';
export { runTrackerGame } from './tracker-game.js';
export type {
  TrackerGameMismatch,
  TrackerGameOptions,
  TrackerGameRecord,
  TrackerGameResult,
} from './tracker-game.js';
export {
  EFFECT_IDS,
  EMPTY_TURN_HISTORY,
  HAZARD_IDS,
  TRACKER_CHECKS,
  extendTurnHistory,
  trackerMismatches,
} from './tracker-check.js';
export type { HistoryPoint, TrackerCheck, TrackerMismatch, TruthHistory, TurnHistory } from './tracker-check.js';
