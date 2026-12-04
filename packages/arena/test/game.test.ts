import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, PlayerAgent, PlayerObservation, SideId } from '@battlelens/core';
import { movesFirst, random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import { FOUR_FORMATS, PROVENANCE, gameOptions } from './helpers.js';

const RANDOM = toFormatId('gen9randombattle');
const OU = toFormatId('gen9ou');
const AGENTS = { p1: random, p2: movesFirst };

function recorder(inner: PlayerAgent, seen: { side: SideId; obs: PlayerObservation }[]): PlayerAgent {
  return {
    kind: 'player',
    info: inner.info,
    start(game) {
      const decide = inner.start(game);
      return (obs): Action => {
        seen.push({ side: game.side, obs });
        return decide(obs);
      };
    },
  };
}

function lastTurnLine(obs: PlayerObservation): string | undefined {
  return obs.newLines.filter((l) => l.startsWith('|turn|')).at(-1);
}

describe('playGame', () => {
  it('plays a game to its end and records it', () => {
    const record = playGame(gameOptions(RANDOM, 0, { p1: random, p2: movesFirst }));
    expect(record).toMatchObject({ schema: 1, label: 'player', format: RANDOM, pair: null, compromised: null });
    expect(record.result.ended).toBe(true);
    expect(['p1', 'p2', 'tie']).toContain(record.result.winner);
    expect(record.logHash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.events.every((e) => e.outcome === 'accepted')).toBe(true);
    expect(record.agents.p1).toEqual({
      kind: 'player',
      id: 'random',
      version: '1',
      settings: {},
      datasets: [],
      seed: expect.any(Number),
    });
    expect(record.provenance).toEqual(PROVENANCE);
  });

  it('the same options give the same record, and the record survives JSON', () => {
    const a = playGame(gameOptions(RANDOM, 1, AGENTS));
    expect(playGame(gameOptions(RANDOM, 1, AGENTS))).toStrictEqual(a);
    expect(JSON.parse(JSON.stringify(a))).toStrictEqual(a);
  });

  it('when both sides act, both are asked at the same turn', () => {
    const seen: { side: SideId; obs: PlayerObservation }[] = [];
    const options = gameOptions(RANDOM, 2, { p1: recorder(random, seen), p2: recorder(movesFirst, seen) });
    const record = playGame(options);
    // Asked in pairs when both act: every p1 observation directly followed by a p2 one has the same turn line.
    let pairs = 0;
    for (let i = 0; i + 1 < seen.length; i++) {
      const a = seen[i]!;
      const b = seen[i + 1]!;
      if (a.side === 'p1' && b.side === 'p2') {
        pairs += 1;
        expect(lastTurnLine(a.obs)).toBe(lastTurnLine(b.obs));
      }
    }
    expect(pairs).toBeGreaterThan(0);
    // One event per question. The order of asking and submitting is checked in game-order.test.ts.
    expect(record.events.length).toBe(seen.length);
  });

  it('the record holds copies of what the caller passed in', () => {
    const pair = { index: 3, game: 1 as const };
    const options = { ...gameOptions(RANDOM, 0, AGENTS), pair, provenance: { ...PROVENANCE } };
    const record = playGame(options);
    const before = JSON.stringify(record);
    pair.index = 99;
    (options.teams.p1 as { packed: string }).packed = 'changed';
    (options.provenance as { commit: string }).commit = 'changed';
    expect(JSON.stringify(record)).toBe(before);
    expect(record.pair).toEqual({ index: 3, game: 1 });
  });

  it('asks only the side that has to act', () => {
    let single = 0;
    for (let game = 0; game < 5; game++) {
      const seen: { side: SideId; obs: PlayerObservation }[] = [];
      const record = playGame(gameOptions(RANDOM, game, { p1: recorder(random, seen), p2: recorder(movesFirst, seen) }));
      expect(record.result.ended).toBe(true);
      // A decision point with one question is one where the next question is for the same side again, or the last.
      for (let i = 0; i < seen.length; i++) {
        const next = seen[i + 1];
        if (next === undefined || next.side === seen[i]!.side) single += 1;
        else i += 1;
      }
    }
    expect(single).toBeGreaterThan(0);
  });

  it('starts a team-preview format with default from both sides', () => {
    const record = playGame(gameOptions(OU, 0, AGENTS));
    expect(record.events.slice(0, 2).map((e) => e.choice)).toEqual(['default', 'default']);
  });

  it('throws for a format that is not registered, and for an agent that will not start', () => {
    expect(() => playGame({ ...gameOptions(RANDOM, 0, AGENTS), format: toFormatId('gen8ou') })).toThrow(/not registered/);
    const broken: PlayerAgent = {
      kind: 'player',
      info: random.info,
      start() {
        throw new Error('will not start');
      },
    };
    expect(() => playGame(gameOptions(RANDOM, 0, { p1: random, p2: broken }))).toThrow('will not start');
  });

  it('plays one game in each of the four formats, the fixture teams taking turns as p1', () => {
    for (const format of FOUR_FORMATS) {
      const even = playGame(gameOptions(format, 0, AGENTS));
      const odd = playGame(gameOptions(format, 1, AGENTS));
      expect(even.result.ended).toBe(true);
      expect(odd.result.ended).toBe(true);
      if (even.teams.p1.source.kind === 'fixture') {
        expect(odd.teams.p1.source).toEqual(even.teams.p2.source);
      }
    }
  });
});
