import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { movesFirst, random } from '@battlelens/agents';
import { toFormatId } from '@battlelens/core';
import type { PlayerAgent } from '@battlelens/core';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { MatchError, agentSeed, playMatch, replayGame } from '../src/index.js';
import type { MatchPair } from '../src/index.js';
import { PROVENANCE } from './helpers.js';

const RANDOM = toFormatId('gen9randombattle');
const SALT = '00112233445566778899aabbccddeeff';
const OTHER_SALT = 'ffeeddccbbaa99887766554433221100';

function pairs(n: number): MatchPair[] {
  const out: MatchPair[] = [];
  for (let k = 0; k < n; k++) {
    const s1 = seed4(840_000 + 3 * k + 1);
    const s2 = seed4(840_000 + 3 * k + 2);
    out.push({
      seed: seed4(840_000 + 3 * k),
      teams: {
        p1: { packed: generateTeam(RANDOM, s1), source: { kind: 'generated', seed: s1 } },
        p2: { packed: generateTeam(RANDOM, s2), source: { kind: 'generated', seed: s2 } },
      },
    });
  }
  return out;
}

describe('playMatch', () => {
  it('plays each pair twice, agents swapped, teams in place', { timeout: 25_000 }, () => {
    const records = playMatch({
      format: RANDOM,
      agents: [movesFirst, random],
      pairs: pairs(3),
      provenance: PROVENANCE,
      salt: SALT,
    });
    expect(records.map((r) => r.pair)).toEqual(
      [0, 0, 1, 1, 2, 2].map((index, i) => ({ index, game: i % 2 })),
    );
    for (let k = 0; k < 3; k++) {
      const [first, second] = [records[2 * k]!, records[2 * k + 1]!];
      expect([first.agents.p1.id, first.agents.p2.id]).toEqual(['moves-first', 'random']);
      expect([second.agents.p1.id, second.agents.p2.id]).toEqual(['random', 'moves-first']);
      expect(second.teams).toEqual(first.teams);
      expect(second.seed).toEqual(first.seed);
      expect(first.agents.p1.seed).toBe(agentSeed(SALT, first.seed, 'p1', 0));
      expect(second.agents.p2.seed).toBe(agentSeed(SALT, second.seed, 'p2', 1));
    }
  });

  it('agentSeed is the first 4 bytes of SHA-256 over the salted text', () => {
    const seed = seed4(7);
    const digest = createHash('sha256').update(`${SALT}:${seed.join(',')}:p2:1`, 'utf8').digest();
    expect(agentSeed(SALT, seed, 'p2', 1)).toBe(digest.readUInt32BE(0));
  });

  it('another salt gives other agent seeds for the same battle seed', () => {
    const seed = seed4(840_000);
    for (const side of ['p1', 'p2'] as const) {
      for (const game of [0, 1] as const) {
        expect(agentSeed(OTHER_SALT, seed, side, game)).not.toBe(agentSeed(SALT, seed, side, game));
      }
    }
  });

  it('agentSeed differs by side and by game, and is a 32-bit unsigned integer', () => {
    for (const n of [0, 1, 2, 840_000, 999_999]) {
      const seed = seed4(n);
      const values = [
        agentSeed(SALT, seed, 'p1', 0),
        agentSeed(SALT, seed, 'p2', 0),
        agentSeed(SALT, seed, 'p1', 1),
        agentSeed(SALT, seed, 'p2', 1),
      ];
      expect(new Set(values).size).toBe(4);
      for (const x of values) {
        expect(Number.isInteger(x) && x >= 0 && x <= 0xffffffff).toBe(true);
      }
    }
  });

  it('the same match twice gives the same records; every record replays', { timeout: 40_000 }, () => {
    const options = {
      format: RANDOM,
      agents: [movesFirst, random] as const,
      pairs: pairs(tierSize({ smoke: 2, full: 6 })),
      provenance: PROVENANCE,
      salt: SALT,
    };
    const first = playMatch(options);
    const second = playMatch(options);
    expect(second).toEqual(first);
    for (const record of first) expect(replayGame(record)).toEqual([]);
  });

  it('another salt records other agent seeds', { timeout: 25_000 }, () => {
    const options = { format: RANDOM, agents: [movesFirst, random] as const, pairs: pairs(1), provenance: PROVENANCE };
    const first = playMatch({ ...options, salt: SALT });
    const second = playMatch({ ...options, salt: OTHER_SALT });
    expect(second[0]!.agents.p1.seed).not.toBe(first[0]!.agents.p1.seed);
    expect(second[1]!.agents.p2.seed).not.toBe(first[1]!.agents.p2.seed);
  });

  it.each(['', 'ABCDEF0123456789ABCDEF0123456789', '00112233445566778899aabbccddeef', '00112233445566778899aabbccddeeff0', '0011223344556677889g'])(
    'refuses the salt "%s" before playing',
    (salt) => {
      expect(() =>
        playMatch({ format: RANDOM, agents: [movesFirst, random], pairs: pairs(1), provenance: PROVENANCE, salt }),
      ).toThrow(/salt/);
    },
  );

  it('plays nothing for no pairs', () => {
    const agents = [movesFirst, random] as const;
    expect(playMatch({ format: RANDOM, agents, pairs: [], provenance: PROVENANCE, salt: SALT })).toEqual([]);
  });

  it('an error from a game throws a MatchError that names the pair and game and holds the records already played', { timeout: 25_000 }, () => {
    let starts = 0;
    const failure = new Error('start failed');
    const flaky: PlayerAgent = {
      kind: 'player',
      info: { ...random.info, id: 'flaky' },
      start(game) {
        starts += 1;
        if (starts === 2) throw failure;
        return random.start(game);
      },
    };
    let caught: unknown;
    try {
      playMatch({ format: RANDOM, agents: [flaky, movesFirst], pairs: pairs(2), provenance: PROVENANCE, salt: SALT });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MatchError);
    const error = caught as MatchError;
    expect(error.message).toBe('playMatch: pair 0 game 1: start failed');
    expect(error.cause).toBe(failure);
    expect([error.pair, error.game]).toEqual([0, 1]);
    expect(error.records).toHaveLength(1);
    expect(error.records[0]!.pair).toEqual({ index: 0, game: 0 });
  });

  it('refuses two agents with the same id', () => {
    expect(() =>
      playMatch({
        format: RANDOM,
        agents: [movesFirst, movesFirst],
        pairs: pairs(1),
        provenance: PROVENANCE,
        salt: SALT,
      }),
    ).toThrow(/same id/);
  });
});
