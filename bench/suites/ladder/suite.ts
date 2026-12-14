import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { movesFirst } from '@battlelens/agents';
import { isSalt, pairStatistics, playMatch, provenanceOf } from '@battlelens/arena';
import type { Agent, CompromiseReason, GameLabel, GameRecord, PairStatistics } from '@battlelens/arena';
import { buildResultManifest, toFormatId } from '@battlelens/core';
import type { FormatId, ResultManifest } from '@battlelens/core';
import { oracleLookAhead, oracleMaxDamage } from '@battlelens/oracle-agents';
import type { SetTable } from '@battlelens/beliefs';
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import type { LookAheadSettings } from '@battlelens/payoff';
import { beliefMaxDamage, lookAhead, maxDamage } from '@battlelens/reasoning-agents';
import { MAX_PAIRS, pairsFor } from '../shared/seeds.js';
import { createResultFolder, resultFolderName, writeResultFile } from '../throughput/results.js';

export const FORMAT: FormatId = toFormatId('gen9randombattle');
export const BOOTSTRAP_SEED = 20261205;
export const MAX_INCOMPLETE = 0.05;

export type LadderSeeds = 'tuning' | 'reporting';

export interface LadderMatch {
  readonly agent: string;
  readonly opponent: string;
  readonly pairs: number;
}

/** The matches of spec 6.12, in its order. Later waves add theirs; S2-40 pins all eleven. */
export const LADDER: readonly LadderMatch[] = [
  { agent: 'max-damage', opponent: 'moves-first', pairs: 1000 },
  { agent: 'max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
  { agent: 'belief-max-damage', opponent: 'max-damage', pairs: 1000 },
  { agent: 'belief-max-damage', opponent: 'moves-first', pairs: 1000 },
  { agent: 'belief-max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
  { agent: 'look-ahead', opponent: 'belief-max-damage', pairs: 200 },
  { agent: 'look-ahead', opponent: 'moves-first', pairs: 200 },
  { agent: 'look-ahead', opponent: 'oracle-max-damage', pairs: 200 },
  { agent: 'oracle-look-ahead', opponent: 'belief-max-damage', pairs: 200 },
  { agent: 'oracle-look-ahead', opponent: 'moves-first', pairs: 200 },
  { agent: 'oracle-look-ahead', opponent: 'oracle-max-damage', pairs: 200 },
];

/** The agents the ladder can play, by info.id; the belief and look-ahead agents play with the given set table, and both look-ahead agents with the same settings. */
export function ladderAgents(table: SetTable, settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS): Readonly<Record<string, Agent>> {
  const agents: Record<string, Agent> = {};
  for (const agent of [
    maxDamage,
    movesFirst,
    oracleMaxDamage,
    beliefMaxDamage(table),
    lookAhead(table, settings),
    oracleLookAhead(settings),
  ]) {
    agents[agent.info.id] = agent;
  }
  return agents;
}

export interface CompromisedCount {
  readonly reason: CompromiseReason;
  readonly detail: string | null;
  readonly games: number;
}

export interface MatchSummary {
  readonly agent: string;
  readonly opponent: string;
  readonly label: GameLabel;
  readonly pairs: PairStatistics['pairs'];
  /** pairs.incomplete / pairs.played <= MAX_INCOMPLETE. */
  readonly reportable: boolean;
  /** Null when the match is not reportable. */
  readonly statistics: PairStatistics | null;
  /** Sorted by reason, then by detail (no detail first). */
  readonly compromised: readonly CompromisedCount[];
}

const SUITE = 'ladder';
const PACKAGES = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex', 'tsx'];
const LABELS: readonly GameLabel[] = ['player', 'oracle'];

function matchName(match: LadderMatch): string {
  return `${match.agent}:${match.opponent}`;
}

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The statistics of one match, with its compromised games counted by reason and detail. */
export function summariseMatch(records: readonly GameRecord[], match: LadderMatch): MatchSummary {
  const first = records[0];
  if (first === undefined) throw new Error(`summariseMatch: ${matchName(match)} has no records`);
  for (const record of records) {
    if (record.label !== first.label) {
      throw new Error(`summariseMatch: ${matchName(match)} has records with two labels`);
    }
  }
  const statistics = pairStatistics(records, { agent: match.agent, bootstrapSeed: BOOTSTRAP_SEED });
  const reportable = statistics.pairs.incomplete / statistics.pairs.played <= MAX_INCOMPLETE;
  const counts = new Map<string, CompromisedCount>();
  for (const record of records) {
    const c = record.compromised;
    if (c === null) continue;
    const key = JSON.stringify([c.reason, c.detail]);
    const seen = counts.get(key);
    counts.set(key, { reason: c.reason, detail: c.detail, games: (seen?.games ?? 0) + 1 });
  }
  const byDetail = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? -1 : b === null ? 1 : compare(a, b);
  const compromised = [...counts.values()].sort((a, b) => compare(a.reason, b.reason) || byDetail(a.detail, b.detail));
  return {
    agent: match.agent,
    opponent: match.opponent,
    label: first.label,
    pairs: statistics.pairs,
    reportable,
    statistics: reportable ? statistics : null,
    compromised,
  };
}

/** One line: the result, or for a match that is not reportable the pair counts and no figure of strength. */
export function describeMatch(summary: MatchSummary): string {
  const { pairs, statistics } = summary;
  const games =
    summary.compromised.length === 0
      ? 'none'
      : summary.compromised
          .map((c) => `${c.reason}${c.detail === null ? '' : ` (${c.detail})`} ${c.games}`)
          .join(', ');
  const counts = `pairs played ${pairs.played}, complete ${pairs.complete}, incomplete ${pairs.incomplete}`;
  const head = `${summary.agent} vs ${summary.opponent}`;
  if (statistics === null || statistics.meanPairScore === null || statistics.interval === null) {
    return `${head}: not reportable, ${counts}, compromised games ${games}`;
  }
  const { low, high } = statistics.interval;
  return (
    `${head}: mean pair score ${statistics.meanPairScore.toFixed(4)}, 95% interval [${low.toFixed(4)}, ${high.toFixed(4)}], ` +
    `${counts}, compromised games ${games}`
  );
}

export interface Comparison {
  readonly agent: string;
  readonly opponent: string;
  /** Null when the match was not played in this run. */
  readonly reportable: boolean | null;
  readonly mean: number | null;
  readonly interval: { readonly low: number; readonly high: number } | null;
  /** The whole interval is above 0.5; null without a reportable match. */
  readonly beats: boolean | null;
}

export interface PlayerComparisons {
  /** max-damage:moves-first, belief-max-damage:max-damage, look-ahead:belief-max-damage. */
  readonly rungs: readonly Comparison[];
  /** look-ahead:moves-first. */
  readonly hardFloor: Comparison;
}

export interface OracleComparisons {
  /** The three rungs against oracle-max-damage. */
  readonly againstOracleMaxDamage: readonly Comparison[];
  readonly besideTheOracle: readonly {
    readonly opponent: string;
    readonly lookAhead: Comparison;
    readonly oracleLookAhead: Comparison;
  }[];
}

function comparisonOf(matches: readonly MatchSummary[], agent: string, opponent: string): Comparison {
  const summary = matches.find((m) => m.agent === agent && m.opponent === opponent);
  if (summary === undefined) return { agent, opponent, reportable: null, mean: null, interval: null, beats: null };
  const statistics = summary.statistics;
  if (!summary.reportable || statistics === null || statistics.meanPairScore === null || statistics.interval === null) {
    return { agent, opponent, reportable: false, mean: null, interval: null, beats: null };
  }
  const { low, high } = statistics.interval;
  return { agent, opponent, reportable: true, mean: statistics.meanPairScore, interval: { low, high }, beats: low > 0.5 };
}

/** The comparisons between rungs, from the summaries of both labels together. */
export function comparisonsOf(matches: readonly MatchSummary[]): { player: PlayerComparisons; oracle: OracleComparisons } {
  const of = (agent: string, opponent: string): Comparison => comparisonOf(matches, agent, opponent);
  return {
    player: {
      rungs: [
        of('max-damage', 'moves-first'),
        of('belief-max-damage', 'max-damage'),
        of('look-ahead', 'belief-max-damage'),
      ],
      hardFloor: of('look-ahead', 'moves-first'),
    },
    oracle: {
      againstOracleMaxDamage: ['max-damage', 'belief-max-damage', 'look-ahead'].map((a) => of(a, 'oracle-max-damage')),
      besideTheOracle: ['belief-max-damage', 'moves-first', 'oracle-max-damage'].map((opponent) => ({
        opponent,
        lookAhead: of('look-ahead', opponent),
        oracleLookAhead: of('oracle-look-ahead', opponent),
      })),
    },
  };
}

/** One line: the agent and opponent, the mean and interval or why there is none, and the verdict under `verdict` (beats or met). */
export function describeComparison(c: Comparison, verdict: 'beats' | 'met'): string {
  const head = `${c.agent} vs ${c.opponent}`;
  if (c.reportable === null) return `${head}: not played in this run, ${verdict}: not played`;
  if (c.mean === null || c.interval === null) return `${head}: not reportable, no mean or interval, ${verdict}: not reportable`;
  const yes = c.beats === true ? 'yes' : 'no';
  return `${head}: mean ${c.mean.toFixed(4)}, 95% interval [${c.interval.low.toFixed(4)}, ${c.interval.high.toFixed(4)}], ${verdict}: ${yes}`;
}

/** The lines of the player comparisons, rungs then hard floor. */
export function playerComparisonLines(p: PlayerComparisons, hardFloorNote = ''): string[] {
  return [
    ...p.rungs.map((c) => `rung ${describeComparison(c, 'beats')}`),
    `hard floor ${describeComparison(p.hardFloor, 'met')}${hardFloorNote}`,
  ];
}

/** The lines of the oracle comparisons: each rung against oracle-max-damage, then each look-ahead beside its oracle twin. */
export function oracleComparisonLines(o: OracleComparisons): string[] {
  return [
    ...o.againstOracleMaxDamage.map((c) => `against the oracle ${describeComparison(c, 'beats')}`),
    ...o.besideTheOracle.flatMap((b) => [
      `beside the oracle ${describeComparison(b.lookAhead, 'beats')}`,
      `beside the oracle ${describeComparison(b.oracleLookAhead, 'beats')}`,
    ]),
  ];
}

/** The exit code of a ladder run that played: always 0. An unmet hard floor, a rung that does not beat the one below and a match that is not reportable are printed, not failed. */
export function ladderExitCode(comparisons: { player: PlayerComparisons; oracle: OracleComparisons }): number {
  void comparisons;
  return 0;
}

/** Writes manifest.json, games.jsonl and summary.json into a new folder for `label`; throws before creating it when a record has another label. */
export function writeLadderFolder(
  resultsRoot: string,
  label: 'player',
  at: Date,
  seeds: LadderSeeds,
  manifest: ResultManifest,
  records: readonly GameRecord[],
  summary: readonly MatchSummary[],
  comparisons: PlayerComparisons,
): string;
export function writeLadderFolder(
  resultsRoot: string,
  label: 'oracle',
  at: Date,
  seeds: LadderSeeds,
  manifest: ResultManifest,
  records: readonly GameRecord[],
  summary: readonly MatchSummary[],
  comparisons: OracleComparisons,
): string;
export function writeLadderFolder(
  resultsRoot: string,
  label: GameLabel,
  at: Date,
  seeds: LadderSeeds,
  manifest: ResultManifest,
  records: readonly GameRecord[],
  summary: readonly MatchSummary[],
  comparisons: PlayerComparisons | OracleComparisons,
): string {
  records.forEach((record, i) => {
    if (record.label !== label) {
      throw new Error(`writeLadderFolder: record ${i} has label '${record.label}', not '${label}'`);
    }
  });
  const folder = createResultFolder(join(resultsRoot, label), folderName(at, seeds));
  writeResultFile(folder, 'manifest.json', pretty(manifest));
  writeResultFile(folder, 'games.jsonl', records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeResultFile(folder, 'summary.json', pretty({ seeds, matches: summary, comparisons }));
  return folder;
}

function folderName(at: Date, seeds: LadderSeeds): string {
  return resultFolderName(at, `${SUITE}-${seeds}`);
}

export interface RunLadderOptions {
  readonly repoRoot: string;
  readonly resultsRoot: string;
  readonly at: Date;
  readonly command: readonly string[];
  readonly seeds: LadderSeeds;
  /** A quick look: every match plays this many pairs. */
  readonly pairs?: number;
  /** 'agent:opponent' names; every match of the ladder when absent. */
  readonly matches?: readonly string[];
  /** Tests pass their own. */
  readonly ladder?: readonly LadderMatch[];
  readonly agents?: Readonly<Record<string, Agent>>;
  /** The set table the belief agent plays with; its id is written to the manifest. */
  readonly table: SetTable;
  /** K, score and rule of both look-ahead agents; the committed defaults when absent. Not allowed together with `agents`. */
  readonly settings?: LookAheadSettings;
  /** 32 lowercase hex characters keying the agents' seeds; drawn with randomBytes(16) when absent. */
  readonly salt?: string;
  /** Called with the match's printed line as each match finishes, in order. */
  readonly onMatch?: (line: string) => void;
}

/** Plays the chosen matches over the pairs of the chosen seed range, then writes one result folder per label that has a match. */
export function runLadder(options: RunLadderOptions): {
  folders: Partial<Record<GameLabel, string>>;
  lines: string[];
  comparisons: { player: PlayerComparisons; oracle: OracleComparisons };
} {
  const { repoRoot, resultsRoot, at, command, seeds } = options;
  const ladder = options.ladder ?? LADDER;
  const settings = options.settings ?? LOOK_AHEAD_DEFAULTS;
  if (options.agents !== undefined && options.settings !== undefined) {
    throw new TypeError('runLadder: settings and agents are both given; the settings would be ignored');
  }
  // Every key of both, so a field added to the settings is compared too.
  const committed: Readonly<Record<string, unknown>> = { ...LOOK_AHEAD_DEFAULTS };
  const isCommitted = (candidate: Readonly<Record<string, unknown>>): boolean => {
    const keys = new Set([...Object.keys(committed), ...Object.keys(candidate)]);
    return [...keys].every((key) => candidate[key] === committed[key]);
  };
  if (seeds === 'reporting') {
    if (!isCommitted({ ...settings })) throw new TypeError('runLadder: a reporting run plays the committed look-ahead settings');
    // Agents the caller made are held to the same: a look-ahead agent among them must carry the committed settings.
    for (const agent of Object.values(options.agents ?? {})) {
      if ((agent.info.id === 'look-ahead' || agent.info.id === 'oracle-look-ahead') && !isCommitted(agent.info.settings)) {
        throw new TypeError(`runLadder: a reporting run plays the committed look-ahead settings, and ${agent.info.id} was made with others`);
      }
    }
  }
  const agents = options.agents ?? ladderAgents(options.table, settings);
  const salt = options.salt ?? randomBytes(16).toString('hex');
  if (!isSalt(salt)) throw new Error('runLadder: the salt must be exactly 32 lowercase hex characters');

  if (options.matches !== undefined) {
    const known = new Set(ladder.map(matchName));
    for (const name of options.matches) {
      if (!known.has(name)) throw new Error(`unknown match '${name}'; the ladder has ${[...known].join(', ')}`);
    }
  }
  const chosen = ladder
    .filter((m) => options.matches === undefined || options.matches.includes(matchName(m)))
    .map((m) => (options.pairs === undefined ? m : { ...m, pairs: options.pairs }));

  const players = new Map<LadderMatch, readonly [Agent, Agent]>();
  for (const match of chosen) {
    const a = agents[match.agent];
    const b = agents[match.opponent];
    if (a === undefined) throw new Error(`unknown agent '${match.agent}' in match ${matchName(match)}`);
    if (b === undefined) throw new Error(`unknown agent '${match.opponent}' in match ${matchName(match)}`);
    players.set(match, [a, b]);
  }
  const labelOf = (match: LadderMatch): GameLabel => {
    const [a, b] = players.get(match) as readonly [Agent, Agent];
    return a.kind === 'oracle' || b.kind === 'oracle' ? 'oracle' : 'player';
  };

  // Pair k of a range is the same for every count, so the longest set holds the others as prefixes.
  // Generated first: a pair count out of range throws here, before any folder is created. Every count is
  // checked, since the longest is only the largest of them.
  const longest = chosen.reduce((n, m) => Math.max(n, m.pairs), 1);
  for (const match of chosen) {
    if (!Number.isInteger(match.pairs) || match.pairs < 1 || match.pairs > MAX_PAIRS) {
      throw new RangeError(`runLadder: ${matchName(match)}: pairs must be an integer from 1 to ${MAX_PAIRS}, got ${match.pairs}`);
    }
  }
  const all = pairsFor(FORMAT, seeds, longest);

  const wanted = LABELS.filter((label) => chosen.some((m) => labelOf(m) === label));
  for (const label of wanted) {
    const path = join(resultsRoot, label, folderName(at, seeds));
    if (existsSync(path)) throw new Error(`refusing to write into ${path}: it already exists`);
  }
  // An impossible results root fails here, before anything is played.
  for (const label of wanted) mkdirSync(join(resultsRoot, label), { recursive: true });

  // Built before any folder exists, so git.dirty describes the measured tree and not this run's output.
  // The salt is recorded beside the seeds; --salt reproduces the run. The set table's id says which table the belief agent used.
  const manifest = {
    ...buildResultManifest({ repoRoot, command, seeds: all.seeds, packages: PACKAGES }),
    salt,
    table: options.table.id,
    // Only when the ladder made the agents: agents the caller made carry their own settings, which the records' agents hold.
    lookAhead: options.agents === undefined ? settings : null,
  };
  const provenance = provenanceOf(manifest);

  const lines: string[] = [];
  const byLabel: Record<GameLabel, { records: GameRecord[]; summary: MatchSummary[] }> = {
    player: { records: [], summary: [] },
    oracle: { records: [], summary: [] },
  };
  for (const match of chosen) {
    const pair = players.get(match) as readonly [Agent, Agent];
    const records = playMatch({ format: FORMAT, agents: pair, pairs: all.pairs.slice(0, match.pairs), provenance, salt });
    const summary = summariseMatch(records, match);
    const described = describeMatch(summary);
    lines.push(described);
    options.onMatch?.(described);
    const label = labelOf(match);
    byLabel[label].records.push(...records);
    byLabel[label].summary.push(summary);
  }

  // The hard floor is defined on the reporting seeds at full length (spec section 5, point 3); anything else is not it.
  const hardFloorNote =
    options.pairs !== undefined ? ' (quick look: not the hard floor)' : seeds !== 'reporting' ? ' (tuning seeds: not the hard floor)' : '';
  const comparisons = comparisonsOf([...byLabel.player.summary, ...byLabel.oracle.summary]);
  if (wanted.includes('player')) lines.push(...playerComparisonLines(comparisons.player, hardFloorNote));
  if (wanted.includes('oracle')) lines.push(...oracleComparisonLines(comparisons.oracle));

  const folders: Partial<Record<GameLabel, string>> = {};
  let attempted = '';
  try {
    for (const label of wanted) {
      const { records, summary } = byLabel[label];
      attempted = join(resultsRoot, label, folderName(at, seeds));
      folders[label] =
        label === 'player'
          ? writeLadderFolder(resultsRoot, label, at, seeds, manifest, records, summary, comparisons.player)
          : writeLadderFolder(resultsRoot, label, at, seeds, manifest, records, summary, comparisons.oracle);
    }
  } catch (error) {
    const written = Object.values(folders);
    throw new Error(
      `could not write the results after playing; folders written: ${written.length === 0 ? 'none' : written.join(', ')}; ` +
        `failed at ${attempted} (it may exist, partly written); ` +
        `${(error as Error).message}\n${lines.join('\n')}`,
      { cause: error },
    );
  }
  return { folders, lines, comparisons };
}
