// The belief measurement: how much weight beliefsOf gives the set an opposing Pokémon really has.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentSeed, isSalt, playGame, provenanceOf } from '@battlelens/arena';
import type { GameRecord, OracleAgent, OracleObservation } from '@battlelens/arena';
import { beliefsOf, setKey, startBelief } from '@battlelens/beliefs';
import type { Belief, PokemonSet, SetTable } from '@battlelens/beliefs';
import { buildResultManifest, opponentOf, toFormatId } from '@battlelens/core';
import type { FormatId, PlayerObservation } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { maxDamage } from '@battlelens/reasoning-agents';
import type { PokemonTruth } from '@battlelens/sim-adapter';
import { pairsFor } from '../shared/seeds.js';
import { createResultFolder, resultFolderName, writeResultFile } from '../throughput/results.js';
import type { CompromisedCount } from '../ladder/suite.js';

export const FORMAT: FormatId = toFormatId('gen9randombattle');
export const DEFAULT_GAMES = 1_000;
const SUITE = 'beliefs';
const PACKAGES = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex', 'tsx'];

export type MissCause = 'unsampled-set' | 'illusion' | 'other';
const CAUSES: readonly MissCause[] = ['unsampled-set', 'illusion', 'other'];

/** One opposing Pokémon that has appeared, at one decision point of the measured side. */
export interface BeliefCase {
  readonly game: number;
  readonly turn: number;
  readonly name: string;
  readonly species: string;
  /** The true set is among the start of the belief: the sets of every table key its first-shown forme stands for. */
  readonly inTable: boolean;
  /** The belief's weight on the true set. */
  readonly trueWeight: number;
  /** The start's weight on the true set: the same with no evidence. */
  readonly startWeight: number;
  /** How many sets are still possible. */
  readonly sets: number;
  readonly fits: boolean;
  /** Set when trueWeight is 0 or fits is false. */
  readonly cause: MissCause | null;
}

export interface BeliefBucket {
  readonly cases: number;
  /** A rate. */
  readonly inTable: number;
  /** A rate. */
  readonly trueWeightAboveZero: number;
  readonly meanTrueWeight: number;
  readonly meanStartWeight: number;
  readonly meanSets: number;
  readonly notFitting: Readonly<Record<MissCause, number>>;
}

export interface SpeciesMisses {
  readonly species: string;
  /** Cases whose true set is not in the start. */
  readonly notInTable: number;
  /** Cases with trueWeight 0 or fits false, whatever the cause. */
  readonly notFitting: number;
  readonly cases: number;
}

export interface BeliefSummary {
  readonly games: number;
  readonly table: string;
  readonly overall: BeliefBucket;
  readonly byTurn: readonly (BeliefBucket & { readonly turns: '1-5' | '6-15' | '16+' })[];
  readonly compromised: readonly CompromisedCount[];
  /** The species with the most cases that are not in the table or not fitting, most first (at most 10). */
  readonly topMisses: readonly SpeciesMisses[];
}

const TURN_BUCKETS = ['1-5', '6-15', '16+'] as const;
const turnBucket = (turn: number): (typeof TURN_BUCKETS)[number] => (turn <= 5 ? '1-5' : turn <= 15 ? '6-15' : '16+');

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The set a Pokémon was created with, in the form the table holds. */
function createdSet(pokemon: PokemonTruth): PokemonSet {
  const c = pokemon.created;
  return {
    moves: [...c.moves].sort(byCodeUnit),
    item: c.item,
    ability: c.ability,
    teraType: c.teraType,
    level: c.level,
    evs: c.evs,
    ivs: c.ivs,
    nature: c.nature,
  };
}

const weightOn = (belief: Belief, key: string): number =>
  belief.sets.filter((w) => setKey(w.set) === key).reduce((total, w) => total + w.weight, 0);

/**
 * The measured side. It hands max-damage every observation (so its tracker sees every line), builds its own
 * view from the same observations, and at each decision compares the beliefs about the opposing team with the
 * sets truth says its Pokémon were created with, matching them by name.
 */
function measuredAgent(table: SetTable, game: number, sink: BeliefCase[]): OracleAgent {
  return {
    kind: 'oracle',
    info: { ...maxDamage.info, id: 'max-damage-beliefs' },
    start(start) {
      const decide = maxDamage.start(start);
      const viewOf = createPlayerView(start);
      return (observation: OracleObservation) => {
        const shown: PlayerObservation = {
          format: observation.format,
          side: observation.side,
          request: observation.request,
          legalActions: observation.legalActions,
          newLines: observation.newLines,
          refused: null,
        };
        const action = decide(shown);
        const view = viewOf(shown);
        const beliefs = beliefsOf(view, table);
        const trueTeam = observation.truth.sides[opponentOf(view.side)].team;
        const illusion = trueTeam.some((pokemon) => pokemon.baseAbility === 'illusion');
        const tracked = view.tracked.sides[opponentOf(view.side)].team;
        tracked.forEach((pokemon, i) => {
          const belief = beliefs[i]!;
          const actual = trueTeam.find((candidate) => candidate.name === pokemon.name);
          if (actual === undefined) throw new Error(`the tracked Pokémon ${pokemon.name} has no Pokémon of that name in truth`);
          const key = setKey(createdSet(actual));
          const startWeight = weightOn(startBelief(pokemon.name, pokemon.firstSpecies, table), key);
          const trueWeight = weightOn(belief, key);
          const inTable = startWeight > 0;
          const missed = trueWeight === 0 || !belief.fits;
          sink.push({
            game,
            turn: view.turn,
            name: pokemon.name,
            species: pokemon.firstSpecies,
            inTable,
            trueWeight,
            startWeight,
            sets: belief.sets.length,
            fits: belief.fits,
            cause: !missed ? null : illusion ? 'illusion' : !inTable ? 'unsampled-set' : 'other',
          });
        });
        return action;
      };
    },
  };
}

const mean = (values: readonly number[]): number => (values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length);
const rate = (cases: readonly BeliefCase[], test: (c: BeliefCase) => boolean): number =>
  cases.length === 0 ? 0 : cases.filter(test).length / cases.length;

export function bucketOf(cases: readonly BeliefCase[]): BeliefBucket {
  const notFitting: Record<MissCause, number> = { 'unsampled-set': 0, illusion: 0, other: 0 };
  for (const c of cases) if (c.cause !== null) notFitting[c.cause]++;
  return {
    cases: cases.length,
    inTable: rate(cases, (c) => c.inTable),
    trueWeightAboveZero: rate(cases, (c) => c.trueWeight > 0),
    meanTrueWeight: mean(cases.map((c) => c.trueWeight)),
    meanStartWeight: mean(cases.map((c) => c.startWeight)),
    meanSets: mean(cases.map((c) => c.sets)),
    notFitting,
  };
}

function compromisedOf(records: readonly GameRecord[]): CompromisedCount[] {
  const counts = new Map<string, CompromisedCount>();
  for (const record of records) {
    const c = record.compromised;
    if (c === null) continue;
    const key = JSON.stringify([c.reason, c.detail]);
    const seen = counts.get(key);
    counts.set(key, { reason: c.reason, detail: c.detail, games: (seen?.games ?? 0) + 1 });
  }
  const byDetail = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? -1 : b === null ? 1 : byCodeUnit(a, b);
  return [...counts.values()].sort((a, b) => byCodeUnit(a.reason, b.reason) || byDetail(a.detail, b.detail));
}

function topMissesOf(cases: readonly BeliefCase[]): SpeciesMisses[] {
  const by = new Map<string, { notInTable: number; notFitting: number; cases: number }>();
  for (const c of cases) {
    const entry = by.get(c.species) ?? { notInTable: 0, notFitting: 0, cases: 0 };
    entry.cases++;
    if (!c.inTable) entry.notInTable++;
    if (c.cause !== null) entry.notFitting++;
    by.set(c.species, entry);
  }
  return [...by.entries()]
    .map(([species, entry]) => ({ species, ...entry }))
    .filter((entry) => entry.notInTable > 0 || entry.notFitting > 0)
    .sort((a, b) => b.notInTable + b.notFitting - (a.notInTable + a.notFitting) || byCodeUnit(a.species, b.species))
    .slice(0, 10);
}

export function summariseBeliefs(
  cases: readonly BeliefCase[],
  records: readonly GameRecord[],
  games: number,
  table: string,
): BeliefSummary {
  return {
    games,
    table,
    overall: bucketOf(cases),
    byTurn: TURN_BUCKETS.map((turns) => ({ turns, ...bucketOf(cases.filter((c) => turnBucket(c.turn) === turns)) })),
    compromised: compromisedOf(records),
    topMisses: topMissesOf(cases),
  };
}

const pct = (n: number): string => `${(100 * n).toFixed(2)}%`;

function describeBucket(label: string, bucket: BeliefBucket): string {
  const { notFitting } = bucket;
  return (
    `${label}: cases ${bucket.cases}, true set in the table ${pct(bucket.inTable)}, weight on it above 0 ${pct(bucket.trueWeightAboveZero)}, ` +
    `mean weight on it ${bucket.meanTrueWeight.toFixed(4)} (start ${bucket.meanStartWeight.toFixed(4)}), mean sets ${bucket.meanSets.toFixed(2)}, ` +
    `not fitting ${CAUSES.map((cause) => `${cause} ${notFitting[cause]}`).join(', ')}`
  );
}

export function describeBeliefs(summary: BeliefSummary): string[] {
  const compromised =
    summary.compromised.length === 0
      ? 'none'
      : summary.compromised.map((c) => `${c.reason}${c.detail === null ? '' : ` (${c.detail})`} ${c.games}`).join(', ');
  return [
    `beliefs over ${summary.games} games with the table ${summary.table}; compromised games ${compromised}`,
    describeBucket('overall', summary.overall),
    ...summary.byTurn.map((bucket) => describeBucket(`turns ${bucket.turns}`, bucket)),
    ...summary.topMisses.map((m) => `misses ${m.species}: not in table ${m.notInTable}, not fitting ${m.notFitting}, of ${m.cases} cases`),
  ];
}

export interface RunBeliefsOptions {
  readonly repoRoot: string;
  readonly resultsRoot: string;
  readonly at: Date;
  readonly games: number;
  readonly table: SetTable;
  readonly command: readonly string[];
  /** 32 lowercase hex characters keying the agents' seeds; drawn with randomBytes(16) when absent. */
  readonly salt?: string;
}

/**
 * Game k is game 0 of pair k of the measurement range: the measured side (p1) against max-damage. Writes
 * <resultsRoot>/oracle/<stamp>-beliefs/ with manifest.json, games.jsonl and summary.json.
 */
export function runBeliefs(options: RunBeliefsOptions): {
  folder: string;
  lines: string[];
  cases: BeliefCase[];
  summary: BeliefSummary;
} {
  const { repoRoot, resultsRoot, at, games, table, command } = options;
  const salt = options.salt ?? randomBytes(16).toString('hex');
  if (!isSalt(salt)) throw new Error('runBeliefs: the salt must be exactly 32 lowercase hex characters');
  const root = join(resultsRoot, 'oracle');
  const name = resultFolderName(at, SUITE);
  if (existsSync(join(root, name))) throw new Error(`refusing to write into ${join(root, name)}: it already exists`);
  // Generated first: a count out of range throws here, before any folder is created.
  const all = pairsFor(FORMAT, 'measurement', games);
  mkdirSync(root, { recursive: true });

  const manifest = { ...buildResultManifest({ repoRoot, command, seeds: all.seeds, packages: PACKAGES }), salt };
  const provenance = provenanceOf(manifest);
  const cases: BeliefCase[] = [];
  const records: GameRecord[] = [];
  all.pairs.forEach((pair, k) => {
    records.push(
      playGame({
        format: FORMAT,
        seed: pair.seed,
        teams: pair.teams,
        agents: { p1: measuredAgent(table, k, cases), p2: maxDamage },
        agentSeeds: { p1: agentSeed(salt, pair.seed, 'p1', 0), p2: agentSeed(salt, pair.seed, 'p2', 0) },
        provenance,
        pair: { index: k, game: 0 },
      }),
    );
  });

  const summary = summariseBeliefs(cases, records, games, table.id);
  const folder = createResultFolder(root, name);
  writeResultFile(folder, 'manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  writeResultFile(folder, 'games.jsonl', records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeResultFile(folder, 'summary.json', `${JSON.stringify(summary, null, 2)}\n`);
  return { folder, lines: describeBeliefs(summary), cases, summary };
}
