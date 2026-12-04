import { describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action, PlayerAgent } from '@battlelens/core';
import { importTeam } from '@battlelens/sim-adapter';
import { playGame, replayGame } from '@battlelens/arena';
import type { GameRecord, Provenance, RecordTeam } from '@battlelens/arena';
import { oracleMaxDamage } from '../src/index.js';

const FORMAT = toFormatId('gen9nationaldexag');

const PROVENANCE: Provenance = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: { '@battlelens/oracle-agents': '0.0.0' },
};

// The position S1-19 found: p1 leads Aegislash, a legal species the calculator's Generation 9 data does not know
// under the simulator's name (it has Aegislash-Blade, -Shield and -Both only).
const P1_TEXT = [
  'Aegislash @ Leftovers',
  'Ability: Stance Change',
  'Level: 100',
  'EVs: 252 HP / 252 SpA / 4 SpD',
  'Quiet Nature',
  '- Shadow Ball',
  '- Flash Cannon',
].join('\n');

const P2_TEXT = [
  'Pikachu @ Light Ball',
  'Ability: Static',
  'Level: 100',
  'EVs: 252 Atk / 4 SpD / 252 Spe',
  'Jolly Nature',
  '- Quick Attack',
  '- Thunderbolt',
].join('\n');

const P1_PACKED = 'Aegislash||Leftovers|StanceChange|ShadowBall,FlashCannon|Quiet|252,,,252,4,|||||';
const P2_PACKED = 'Pikachu||LightBall|Static|QuickAttack,Thunderbolt|Jolly|,252,,,4,252|||||';

function recordTeam(text: string): RecordTeam {
  return { packed: importTeam(text), source: { kind: 'fixture', id: 'test' } };
}

/** Takes the first listed action; only team preview's `default` is reached in this game. */
const firstAction: PlayerAgent = {
  kind: 'player',
  info: { id: 'first-action', version: '1', settings: {}, datasets: [] },
  start() {
    return (observation): Action => {
      const first = observation.legalActions[0];
      if (first === undefined) throw new Error('no legal actions');
      if (first.kind === 'default') return { kind: 'default' };
      throw new Error('the game went past team preview');
    };
  },
};

function play(): GameRecord {
  return playGame({
    format: FORMAT,
    seed: toSeed([1, 2, 3, 4]),
    teams: { p1: recordTeam(P1_TEXT), p2: recordTeam(P2_TEXT) },
    agents: { p1: oracleMaxDamage, p2: firstAction },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

describe('a calculator error in a real game', () => {
  it('pins the position: the team texts pack to the strings S1-19 measured', () => {
    expect(importTeam(P1_TEXT)).toBe(P1_PACKED);
    expect(importTeam(P2_TEXT)).toBe(P2_PACKED);
  });

  it('a damage query the calculator refuses compromises the game; it is never scored as zero', () => {
    const record = play();
    expect(record.label).toBe('oracle');
    expect(record.compromised).toMatchObject({ reason: 'calculator-error', side: 'p1', detail: 'unsupported-species' });
    expect(record.compromised?.message).toContain('Aegislash');
    expect(record.result).toMatchObject({ ended: false, winner: null });
    // The compromise comes at the first move decision, before p1 submits anything but team preview's default.
    const p1Choices = record.events
      .filter((e) => e.side === 'p1' && 'choice' in e)
      .map((e) => (e as { choice: string }).choice);
    expect(p1Choices).toEqual(['default']);
    expect(replayGame(record)).toEqual([]);
    expect(replayGame(JSON.parse(JSON.stringify(record)) as GameRecord)).toEqual([]);
  });
});
