// The failure measurement of the look-ahead (spec 6.10, 6.12; test 11): how often payoffTable throws on real positions.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentSeed, isSalt, playGame, provenanceOf } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { beliefsOf, sampleSets } from '@battlelens/beliefs';
import type { SetTable } from '@battlelens/beliefs';
import { AdapterError, buildResultManifest, mulberry32, toFormatId } from '@battlelens/core';
import type { FormatId, PlayerAgent } from '@battlelens/core';
import { payoffTable } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import { beliefMaxDamage } from '@battlelens/reasoning-agents';
import { MAX_PAIRS, pairsFor } from '../shared/seeds.js';
import { createResultFolder, resultFolderName, writeResultFile } from '../throughput/results.js';
import type { CompromisedCount } from '../ladder/suite.js';

export const FORMAT: FormatId = toFormatId('gen9randombattle');
export const DEFAULT_GAMES = 300;
/** The least number of decisions the measurement must cover. */
export const MIN_DECISIONS = 6_000;
/** The least number of games the measurement must cover. */
export const MIN_GAMES = 200;
/**
 * The most failed decisions allowed per MIN_DECISIONS decisions (owner's ruling): the threshold is a rate,
 * failed / decisions <= MAX_FAILED / MIN_DECISIONS (about 0.083%), not a fixed count. See `withinThreshold`.
 */
export const MAX_FAILED = 5;
const SUITE = 'look-ahead-failures';
const PACKAGES = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex', 'tsx'];

export interface FailureCount {
  readonly reason: string;
  /** Which step of payoffTable failed, from the outermost message with its varying parts removed. */
  readonly stage: string;
  /** The innermost Error's message in the cause chain. */
  readonly message: string;
  readonly decisions: number;
  readonly firstGame: number;
  /** The turn of the first failed decision, in firstGame. */
  readonly firstTurn: number;
}

export interface FailureSummary {
  readonly games: number;
  readonly k: number;
  readonly table: string;
  readonly decisions: number;
  readonly failed: number;
  /** games >= MIN_GAMES and decisions >= MIN_DECISIONS. */
  readonly enough: boolean;
  /** enough && no compromised game (it cuts its decisions short) && failed / decisions <= MAX_FAILED / MIN_DECISIONS. */
  readonly withinThreshold: boolean;
  /** By reason, stage and message, most frequent first. */
  readonly failures: readonly FailureCount[];
  readonly decisionsPerGame: number;
  /** Milliseconds around the payoffTable call, over every timed decision (failed ones too). Never in a record. */
  readonly msPerDecision: { readonly mean: number; readonly median: number; readonly p95: number };
  readonly compromised: readonly CompromisedCount[];
}

interface Observed {
  decisions: number;
  readonly failed: { game: number; turn: number; reason: string; stage: string; message: string }[];
  readonly times: number[];
}

/** The step of payoffTable named by the outermost message (table.ts `fail`), without the data embedded in it. */
export function stageOf(message: string): string {
  if (/^sample \d+ could not be described/.test(message)) return 'describe';
  if (message.startsWith('the columns could not be read')) return 'columns';
  if (message.startsWith('the position could not be rebuilt')) return 'rebuild';
  if (message.startsWith('the row ') && message.includes(' could not be submitted')) return 'submit';
  if (message.startsWith('the turn for the row ')) return 'turn';
  return 'other';
}

/** The message of the innermost cause (a non-Error cause as text); the walk stops after 20 links, so a loop cannot hang it. */
function innermostMessage(error: Error): string {
  let inner: Error = error;
  for (let links = 0; inner.cause instanceof Error && links < 20; links++) inner = inner.cause;
  return inner.cause !== undefined && !(inner.cause instanceof Error) ? String(inner.cause) : inner.message;
}

/**
 * Answers what belief-max-damage answers. At each ordinary move request with more than one legal action it also
 * builds its own view, draws `k` samples from its beliefs and builds a payoff table, which is discarded. A throw from
 * payoffTable (only there) is counted and the game goes on. A request asked again after a refusal
 * (`observation.refused !== null`) is not counted, timed or given a table; the inner agent still decides.
 */
function measuredAgent(table: SetTable, k: number, game: number, payoff: typeof payoffTable, seen: Observed): PlayerAgent {
  const inner = beliefMaxDamage(table);
  return {
    kind: 'player',
    info: { id: SUITE, version: '1', settings: { k }, datasets: [table.id] },
    start(start) {
      const decide = inner.start(start);
      const view = createPlayerView(start);
      const random = mulberry32(start.seed);
      return (observation) => {
        const now = view(observation);
        const action = decide(observation);
        // After a refusal the arena asks the same request again: it is not a new decision.
        if (observation.refused !== null) return action;
        if (now.requestKind !== 'move' || now.legalActions.length < 2) return action;
        const beliefs = beliefsOf(now, table);
        const samples = Array.from({ length: k }, () => sampleSets(beliefs, random));
        const seed = Math.floor(random() * 4294967296);
        const began = performance.now();
        try {
          payoff(now, samples, {}, seed);
        } catch (error) {
          const e = error as Error;
          seen.failed.push({
            game,
            turn: now.turn,
            reason: error instanceof AdapterError ? error.reason : e.name,
            stage: stageOf(e.message),
            message: innermostMessage(e),
          });
        }
        seen.times.push(performance.now() - began);
        seen.decisions += 1;
        return action;
      };
    },
  };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function timesOf(times: readonly number[]): FailureSummary['msPerDecision'] {
  if (times.length === 0) return { mean: 0, median: 0, p95: 0 };
  const sorted = [...times].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return {
    mean: times.reduce((sum, t) => sum + t, 0) / times.length,
    median,
    p95: sorted[Math.ceil(0.95 * sorted.length) - 1] as number,
  };
}

export function summariseFailures(seen: Observed, records: readonly GameRecord[], games: number, k: number, table: string): FailureSummary {
  const groups = new Map<string, FailureCount>();
  for (const f of seen.failed) {
    const key = JSON.stringify([f.reason, f.stage, f.message]);
    const had = groups.get(key);
    groups.set(
      key,
      had === undefined
        ? { reason: f.reason, stage: f.stage, message: f.message, decisions: 1, firstGame: f.game, firstTurn: f.turn }
        : { ...had, decisions: had.decisions + 1 },
    );
  }
  const failures = [...groups.values()].sort(
    (a, b) => b.decisions - a.decisions || compare(a.reason, b.reason) || compare(a.stage, b.stage) || compare(a.message, b.message),
  );
  const counts = new Map<string, CompromisedCount>();
  for (const record of records) {
    const c = record.compromised;
    if (c === null) continue;
    const key = JSON.stringify([c.reason, c.detail]);
    counts.set(key, { reason: c.reason, detail: c.detail, games: (counts.get(key)?.games ?? 0) + 1 });
  }
  const byDetail = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? -1 : b === null ? 1 : compare(a, b));
  const compromised = [...counts.values()].sort((a, b) => compare(a.reason, b.reason) || byDetail(a.detail, b.detail));
  const { decisions } = seen;
  const failed = seen.failed.length;
  const enough = games >= MIN_GAMES && decisions >= MIN_DECISIONS;
  return {
    games,
    k,
    table,
    decisions,
    failed,
    enough,
    withinThreshold: enough && compromised.length === 0 && failed * MIN_DECISIONS <= MAX_FAILED * decisions,
    failures,
    decisionsPerGame: decisions / games,
    msPerDecision: timesOf(seen.times),
    compromised,
  };
}

export function describeFailures(summary: FailureSummary): string[] {
  const compromised =
    summary.compromised.length === 0
      ? 'none'
      : summary.compromised.map((c) => `${c.reason}${c.detail === null ? '' : ` (${c.detail})`} ${c.games}`).join(', ');
  const ms = summary.msPerDecision;
  return [
    `look-ahead failures over ${summary.games} games, k ${summary.k}, table ${summary.table}; compromised games ${compromised}`,
    `decisions ${summary.decisions} (${summary.decisionsPerGame.toFixed(2)} per game), failed ${summary.failed}, ` +
      `enough ${summary.enough}, within threshold ${summary.withinThreshold}` +
      (summary.compromised.length === 0 ? '' : ` (${summary.compromised.reduce((sum, c) => sum + c.games, 0)} compromised games)`),
    `ms per decision: mean ${ms.mean.toFixed(1)}, median ${ms.median.toFixed(1)}, p95 ${ms.p95.toFixed(1)}`,
    ...summary.failures.map((f) => `failure ${f.reason} (${f.stage}): ${f.message} (decisions ${f.decisions}, first game ${f.firstGame} turn ${f.firstTurn})`),
  ];
}

export interface RunFailuresOptions {
  readonly repoRoot: string;
  readonly resultsRoot: string;
  readonly at: Date;
  readonly command: readonly string[];
  readonly games: number;
  readonly k: number;
  readonly table: SetTable;
  /** Tests pass one made to fail. */
  readonly payoff?: typeof payoffTable;
  /** 32 lowercase hex characters keying the agents' seeds; drawn with randomBytes(16) when absent. */
  readonly salt?: string;
}

/**
 * Game k is game 0 of pair k of the measurement range, belief-max-damage against belief-max-damage; p1 also builds a payoff
 * table at each ordinary decision. Writes <resultsRoot>/player/<stamp>-look-ahead-failures/ with manifest.json, games.jsonl
 * and summary.json. The times are in the summary and the printed lines only.
 */
export function runFailures(options: RunFailuresOptions): { folder: string; lines: string[]; summary: FailureSummary } {
  const { repoRoot, resultsRoot, at, games, k, table, command } = options;
  const payoff = options.payoff ?? payoffTable;
  const salt = options.salt ?? randomBytes(16).toString('hex');
  if (!isSalt(salt)) throw new Error('runFailures: the salt must be exactly 32 lowercase hex characters');
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`runFailures: k must be a positive integer, got ${String(k)}`);
  if (!Number.isInteger(games) || games < 1 || games > MAX_PAIRS) {
    throw new RangeError(`runFailures: games must be an integer from 1 to ${MAX_PAIRS}, got ${String(games)}`);
  }
  const root = join(resultsRoot, 'player');
  const name = resultFolderName(at, SUITE);
  if (existsSync(join(root, name))) throw new Error(`refusing to write into ${join(root, name)}: it already exists`);
  const all = pairsFor(FORMAT, 'measurement', games);
  mkdirSync(root, { recursive: true });

  const manifest = { ...buildResultManifest({ repoRoot, command, seeds: all.seeds, packages: PACKAGES }), salt, table: table.id, k };
  const provenance = provenanceOf(manifest);
  const seen: Observed = { decisions: 0, failed: [], times: [] };
  const records: GameRecord[] = [];
  const opponent = beliefMaxDamage(table);
  all.pairs.forEach((pair, index) => {
    records.push(
      playGame({
        format: FORMAT,
        seed: pair.seed,
        teams: pair.teams,
        agents: { p1: measuredAgent(table, k, index, payoff, seen), p2: opponent },
        agentSeeds: { p1: agentSeed(salt, pair.seed, 'p1', 0), p2: agentSeed(salt, pair.seed, 'p2', 0) },
        provenance,
        pair: { index, game: 0 },
      }),
    );
  });

  const summary = summariseFailures(seen, records, games, k, table.id);
  const folder = createResultFolder(root, name);
  writeResultFile(folder, 'manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  writeResultFile(folder, 'games.jsonl', records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeResultFile(folder, 'summary.json', `${JSON.stringify(summary, null, 2)}\n`);
  return { folder, lines: describeFailures(summary), summary };
}
