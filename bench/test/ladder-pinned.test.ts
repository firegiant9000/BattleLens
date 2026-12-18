import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { playMatch, provenanceOf } from '@battlelens/arena';
import { buildResultManifest } from '@battlelens/core';
import { FORMAT, LADDER, ladderAgents } from '../suites/ladder/suite.js';
import { pairsFor } from '../suites/shared/seeds.js';
import { loadSetTable } from '../suites/sets/build.js';

// Test 4 of docs/STAGE3_SPEC.md section 7: Stage 2's ladder holds. The eleven matches of the Stage 2 list,
// at 1 pair on the tuning seeds, with the salt of reporting run 1 (decision 0046, item 2), give the games
// whose log hashes were computed at 121060d, before the suite was changed, in one process. Each line is
// "agent:opponent pair game logHash", as printed by the script that made them.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SALT = 'efefd906a441b5f2d6f8d36f0514934b';
const OTHER_SALT = '00112233445566778899aabbccddeeff';
const PAIRS = 1;

const PINNED_AT_121060D = [
  'max-damage:moves-first pair 0 game 0 932375091ee77faa842cbf97754e4a86fb51c17f25057753f9636e8073eaf36a',
  'max-damage:moves-first pair 0 game 1 cefd85af38f3be21450cac988b50c06ec7a5c81bc790a2a33471bc3cfdb5ba42',
  'max-damage:oracle-max-damage pair 0 game 0 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'max-damage:oracle-max-damage pair 0 game 1 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'belief-max-damage:max-damage pair 0 game 0 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'belief-max-damage:max-damage pair 0 game 1 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'belief-max-damage:moves-first pair 0 game 0 932375091ee77faa842cbf97754e4a86fb51c17f25057753f9636e8073eaf36a',
  'belief-max-damage:moves-first pair 0 game 1 79a4e7c1147cfe5ee1c5eba41c3460f5d9a4b61a28eed0cccff4fa7cb65ef328',
  'belief-max-damage:oracle-max-damage pair 0 game 0 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'belief-max-damage:oracle-max-damage pair 0 game 1 4758f0cfcc2a3c6f2ba7094b1e67435880a5059967c1bf167d3a519503838829',
  'look-ahead:belief-max-damage pair 0 game 0 4a567998426e1f0189f325f9a2c405ffd94063a696e4c693e79e399f488de10b',
  'look-ahead:belief-max-damage pair 0 game 1 3e15d40d11c229e586433ac7bb9960a14788c2c38078a0d58651a29204526fe9',
  'look-ahead:moves-first pair 0 game 0 582aa37a1cba84482914ba5ff9e7ca77abb2f3ad139b7333169fc52513ddaa41',
  'look-ahead:moves-first pair 0 game 1 f23b90a7715fb8c92875d810d9e0c86e3e981cc078d3c9666ee0ecb4c0c93194',
  'look-ahead:oracle-max-damage pair 0 game 0 4a567998426e1f0189f325f9a2c405ffd94063a696e4c693e79e399f488de10b',
  'look-ahead:oracle-max-damage pair 0 game 1 3e15d40d11c229e586433ac7bb9960a14788c2c38078a0d58651a29204526fe9',
  'oracle-look-ahead:belief-max-damage pair 0 game 0 78605263995135381df7cc71d910e3ad2ec1df238c953a6b9d35c9e01a520bdf',
  'oracle-look-ahead:belief-max-damage pair 0 game 1 7531a4cc6e3ceff73db4a40e6d1b5b09c5a3d3761c6529f9b3a1241bb7366572',
  'oracle-look-ahead:moves-first pair 0 game 0 cfe4dffc31929407d6e78dca4bcdc895a693729b22122af0f7dcf583a9c49d76',
  'oracle-look-ahead:moves-first pair 0 game 1 f23b90a7715fb8c92875d810d9e0c86e3e981cc078d3c9666ee0ecb4c0c93194',
  'oracle-look-ahead:oracle-max-damage pair 0 game 0 78605263995135381df7cc71d910e3ad2ec1df238c953a6b9d35c9e01a520bdf',
  'oracle-look-ahead:oracle-max-damage pair 0 game 1 7531a4cc6e3ceff73db4a40e6d1b5b09c5a3d3761c6529f9b3a1241bb7366572',
];

const TABLE = loadSetTable(repoRoot);
const provenance = provenanceOf(buildResultManifest({ repoRoot, command: ['test'], seeds: {}, packages: ['tsx'] }));

/** Plays the matches of the Stage 2 list (all of them, or those named) in this process, with the agents of the ladder, from pair `first`; one line per game. */
function ladderHashes(salt: string, first = 0, only?: string): string[] {
  const agents = ladderAgents(TABLE);
  const { pairs } = pairsFor(FORMAT, 'tuning', first + PAIRS);
  const lines: string[] = [];
  for (const match of LADDER) {
    const name = `${match.agent}:${match.opponent}`;
    if (only !== undefined && name !== only) continue;
    const records = playMatch({
      format: FORMAT,
      agents: [agents[match.agent]!, agents[match.opponent]!],
      pairs: pairs.slice(first),
      provenance,
      salt,
    });
    records.forEach((record, i) => {
      lines.push(`${name} pair ${first + Math.floor(i / 2)} game ${i % 2} ${record.logHash}`);
    });
  }
  return lines;
}

const pinnedFor = (name: string): string[] => PINNED_AT_121060D.filter((line) => line.startsWith(`${name} `));

describe('Stage 2 ladder pinned at 121060d', () => {
  it('the Stage 2 list, with the salt of reporting run 1, gives the log hashes of 121060d', { timeout: 900_000 }, () => {
    expect(PINNED_AT_121060D).toHaveLength(LADDER.length * PAIRS * 2);
    expect(ladderHashes(SALT)).toEqual(PINNED_AT_121060D);
  });

  it('another salt changes the hashes of a match that plays from its seed, so a changed salt fails the pin', { timeout: 300_000 }, () => {
    const name = 'look-ahead:moves-first';
    expect(ladderHashes(SALT, 0, name)).toEqual(pinnedFor(name));
    expect(ladderHashes(OTHER_SALT, 0, name)).not.toEqual(pinnedFor(name));
  });

  it('other pairs change the hashes, so a changed battle seed fails the pin', { timeout: 120_000 }, () => {
    const name = 'max-damage:moves-first';
    const shifted = ladderHashes(SALT, PAIRS, name);
    expect(shifted).toHaveLength(2);
    const pinnedHashes = PINNED_AT_121060D.map((line) => line.slice(line.lastIndexOf(' ') + 1));
    for (const line of shifted) expect(pinnedHashes).not.toContain(line.slice(line.lastIndexOf(' ') + 1));
    expect(ladderHashes(SALT, 0, name)).toEqual(pinnedFor(name));
  });
});
