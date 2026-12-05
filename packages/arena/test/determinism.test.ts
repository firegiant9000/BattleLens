import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { movesFirst, random } from '@battlelens/agents';
import { tierSize } from '@battlelens/testkit';
import { playGame, replayGame } from '../src/index.js';
import type { GameRecord } from '../src/index.js';
import { FOUR_FORMATS, gameOptions, set, team } from './helpers.js';

const n = tierSize({ smoke: 5, full: 50 });

/** movesFirst is p1 in even games and p2 in odd ones; random plays the other side. */
function optionsFor(format: FormatId, game: number) {
  const agents = game % 2 === 0 ? { p1: movesFirst, p2: random } : { p1: random, p2: movesFirst };
  return gameOptions(format, game, agents);
}

/** Log hash of game 0 of each format, as produced on Windows; CI on Linux confirms them. */
const PINNED: Readonly<Record<string, string>> = {
  gen9randombattle: '0db88817149d0e20f08e95f90b05b60ccd7fa58309f4fd1ac83fe8357c29cd54',
  gen7randombattle: '18bcfaba78783b17d499b657943afafab163b01699364f02fcf636a946119260',
  gen9ou: 'dbd69cadef00dfba0a333f4729edcbdeaf93d210c3c772bb4e6ba5bd7201400c',
  gen9nationaldexag: '7e47bda943b378fd0219f325d53f0d9b57b5c277e8981a166e0cfab22d0984bd',
};

function accepted(record: GameRecord, suffix: string): number {
  return record.events.filter((e) => e.outcome === 'accepted' && e.choice.endsWith(suffix)).length;
}

const SUFFIXES = [' mega', ' zmove', ' ultra', ' terastallize'] as const;

/** Accepted events ending in each gimmick suffix over the sample of the format. */
function sampleCounts(format: FormatId): Record<(typeof SUFFIXES)[number], number> {
  const counts = { ' mega': 0, ' zmove': 0, ' ultra': 0, ' terastallize': 0 };
  for (let game = 0; game < n; game++) {
    const record = playGame(optionsFor(format, game));
    for (const suffix of SUFFIXES) counts[suffix] += accepted(record, suffix);
  }
  return counts;
}

describe('determinism and replay in four formats', () => {
  it.each(FOUR_FORMATS)('%s: played twice the records are equal, and each replays', { timeout: 25_000 }, (format) => {
    const records: GameRecord[] = [];
    for (let game = 0; game < n; game++) {
      const record = playGame(optionsFor(format, game));
      expect(playGame(optionsFor(format, game))).toStrictEqual(record);
      expect(replayGame(record)).toEqual([]);
      expect(record.compromised).toBeNull();
      records.push(record);
    }
    // Spec 7.5: the games differ by battle seed; in the two random formats each game has its own generated teams.
    expect(new Set(records.map((r) => JSON.stringify(r.seed))).size, `${format} battle seeds`).toBe(records.length);
    if (format === 'gen9randombattle' || format === 'gen7randombattle') {
      const teams = records.flatMap((r) => [r.teams.p1, r.teams.p2]);
      expect(teams.every((t) => t.source.kind === 'generated'), `${format} team sources`).toBe(true);
      expect(new Set(teams.map((t) => t.packed)).size, `${format} distinct teams`).toBe(records.length * 2);
    }
  });

  it.each(FOUR_FORMATS)('%s: game 0 has the pinned log hash on every system', (format) => {
    expect(playGame(optionsFor(format, 0)).logHash).toBe(PINNED[format]);
  });

  it('the gimmicks are used where the format has them', { timeout: 40_000 }, () => {
    const g7 = toFormatId('gen7randombattle');
    const nd = toFormatId('gen9nationaldexag');
    const counts = new Map<string, ReturnType<typeof sampleCounts>>();
    const countsOf = (format: ReturnType<typeof toFormatId>) => {
      const known = counts.get(format) ?? sampleCounts(format);
      counts.set(format, known);
      return known;
    };
    for (const format of [g7, nd]) {
      expect(countsOf(format)[' mega'], `${format} mega`).toBeGreaterThanOrEqual(1);
      expect(countsOf(format)[' zmove'], `${format} zmove`).toBeGreaterThanOrEqual(1);
    }
    for (const format of [toFormatId('gen9randombattle'), toFormatId('gen9ou'), nd]) {
      expect(countsOf(format)[' terastallize'], `${format} terastallize`).toBeGreaterThanOrEqual(1);
    }
  });

  it('Ultra Burst is used and replays', () => {
    const necrozma = team(set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser', 'Earthquake']));
    const blissey = team(set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']));
    const record = playGame({
      ...gameOptions(toFormatId('gen7randombattle'), 0, { p1: movesFirst, p2: random }),
      teams: {
        p1: { packed: necrozma, source: { kind: 'fixture', id: 'necrozma-dusk-mane-ultra-burst' } },
        p2: { packed: blissey, source: { kind: 'fixture', id: 'blissey-seismic-toss' } },
      },
    });
    expect(record.compromised).toBeNull();
    expect(record.events.some((e) => e.side === 'p1' && e.outcome === 'accepted' && e.choice.endsWith(' ultra'))).toBe(true);
    expect(replayGame(record)).toEqual([]);
  });
});
