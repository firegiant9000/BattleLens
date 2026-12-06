import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { movesFirst, random } from '@battlelens/agents';
import { isSalt, pairStatistics, playMatch, provenanceOf } from '@battlelens/arena';
import type { Agent, GameLabel, GameRecord, MatchPair, PairStatistics } from '@battlelens/arena';
import { buildResultManifest, toFormatId } from '@battlelens/core';
import type { FormatId, ResultManifest, Seed } from '@battlelens/core';
import { oracleMaxDamage } from '@battlelens/oracle-agents';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { createResultFolder, resultFolderName, writeResultFile } from '../throughput/results.js';

export const FORMAT: FormatId = toFormatId('gen9randombattle');
export const DEFAULT_PAIRS = 200;
export const BOOTSTRAP_SEED = 20261203;

export interface Match {
  readonly agents: readonly [Agent, Agent];
}

export const MATCHES: readonly Match[] = [
  { agents: [movesFirst, random] },
  { agents: [oracleMaxDamage, movesFirst] },
  { agents: [oracleMaxDamage, random] },
];

export interface RunBaselineOptions {
  readonly repoRoot: string;
  readonly resultsRoot: string;
  readonly at: Date;
  readonly pairs: number;
  readonly command: readonly string[];
  /** Tests pass their own. */
  readonly matches?: readonly Match[];
  /** 32 lowercase hex characters keying the agents' seeds; drawn with randomBytes(16) when absent. */
  readonly salt?: string;
}

/** The manifest of a baseline run: the common manifest plus the salt that keyed the agents' seeds. */
export type BaselineManifest = ResultManifest & { salt: string };

const LABELS: readonly GameLabel[] = ['player', 'oracle'];
const SUITE = 'baseline';
const PACKAGES = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex', 'tsx'];

function labelOf(match: Match): GameLabel {
  return match.agents.some((a) => a.kind === 'oracle') ? 'oracle' : 'player';
}

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Writes manifest.json, games.jsonl and summary.json into a new folder for `label`; throws before creating it when a record has another label. */
export function writeLabelFolder(
  resultsRoot: string,
  label: GameLabel,
  at: Date,
  manifest: ResultManifest | BaselineManifest,
  records: readonly GameRecord[],
  summary: readonly PairStatistics[],
): string {
  records.forEach((record, i) => {
    if (record.label !== label) {
      throw new Error(`writeLabelFolder: record ${i} has label '${record.label}', not '${label}'`);
    }
  });
  const folder = createResultFolder(join(resultsRoot, label), resultFolderName(at, SUITE));
  writeResultFile(folder, 'manifest.json', pretty(manifest));
  writeResultFile(folder, 'games.jsonl', records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeResultFile(folder, 'summary.json', pretty(summary));
  return folder;
}

function describe(stats: PairStatistics): string {
  const mean = stats.meanPairScore === null ? 'no complete pair' : stats.meanPairScore.toFixed(4);
  const interval =
    stats.interval === null ? 'no interval' : `[${stats.interval.low.toFixed(4)}, ${stats.interval.high.toFixed(4)}]`;
  const reasons = Object.entries(stats.compromisedGames);
  const compromised = reasons.length === 0 ? 'none' : reasons.map(([reason, n]) => `${reason} ${n}`).join(', ');
  const by = stats.compromisedBy;
  return (
    `${stats.agent} vs ${stats.opponent}: mean pair score ${mean}, 95% interval ${interval}, ` +
    `complete pairs ${stats.pairs.complete} of ${stats.pairs.played}, compromised games ${compromised} ` +
    `(agent ${by.agent}, opponent ${by.opponent}, arena ${by.arena})`
  );
}

/** Plays every match over the same pairs, then writes one result folder per label that has a match. */
export function runBaseline(options: RunBaselineOptions): { folders: Partial<Record<GameLabel, string>>; lines: string[] } {
  const { repoRoot, resultsRoot, at, pairs, command } = options;
  const matches = options.matches ?? MATCHES;
  const salt = options.salt ?? randomBytes(16).toString('hex');
  // Checked here as well as in playMatch, so a bad salt creates no folder.
  if (!isSalt(salt)) throw new Error('runBaseline: the salt must be exactly 32 lowercase hex characters');

  const wanted = LABELS.filter((label) => matches.some((m) => labelOf(m) === label));
  for (const label of wanted) {
    const path = join(resultsRoot, label, resultFolderName(at, SUITE));
    if (existsSync(path)) throw new Error(`refusing to write into ${path}: it already exists`);
  }
  // An impossible results root fails here, before anything is played.
  for (const label of wanted) mkdirSync(join(resultsRoot, label), { recursive: true });

  const battle: Seed[] = [];
  const teams: Seed[] = [];
  const matchPairs: MatchPair[] = [];
  for (let k = 0; k < pairs; k++) {
    const battleSeed = seed4(1_000_000 + k);
    const p1Seed = seed4(2_000_000 + 2 * k);
    const p2Seed = seed4(2_000_000 + 2 * k + 1);
    battle.push(battleSeed);
    teams.push(p1Seed, p2Seed);
    matchPairs.push({
      seed: battleSeed,
      teams: {
        p1: { packed: generateTeam(FORMAT, p1Seed), source: { kind: 'generated', seed: p1Seed } },
        p2: { packed: generateTeam(FORMAT, p2Seed), source: { kind: 'generated', seed: p2Seed } },
      },
    });
  }

  // Built before any folder exists, so git.dirty describes the measured tree and not this run's output.
  // The salt is recorded beside the seeds (it is a string, so it is a field of its own); --salt reproduces the run.
  const manifest: BaselineManifest = {
    ...buildResultManifest({ repoRoot, command, seeds: { battle, teams }, packages: PACKAGES }),
    salt,
  };
  const provenance = provenanceOf(manifest);

  const lines: string[] = [];
  const byLabel: Record<GameLabel, { records: GameRecord[]; summary: PairStatistics[] }> = {
    player: { records: [], summary: [] },
    oracle: { records: [], summary: [] },
  };
  for (const match of matches) {
    const records = playMatch({ format: FORMAT, agents: match.agents, pairs: matchPairs, provenance, salt });
    const stats = pairStatistics(records, { agent: match.agents[0].info.id, bootstrapSeed: BOOTSTRAP_SEED });
    lines.push(describe(stats));
    const label = labelOf(match);
    byLabel[label].records.push(...records);
    byLabel[label].summary.push(stats);
  }

  const folders: Partial<Record<GameLabel, string>> = {};
  let attempted = '';
  try {
    for (const label of wanted) {
      const { records, summary } = byLabel[label];
      attempted = join(resultsRoot, label, resultFolderName(at, SUITE));
      folders[label] = writeLabelFolder(resultsRoot, label, at, manifest, records, summary);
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
  return { folders, lines };
}
