import { describe, expect, it } from 'vitest';
// The default import, because plain Node gives an ES module no named exports from this CommonJS package.
import ps from 'pokemon-showdown';

const { Battle, Teams } = ps;

describe('pinned simulator (smoke)', () => {
  it('generates a seeded Random Battle team and reaches the first request', () => {
    const p1 = Teams.generate('gen9randombattle', { seed: [1, 2, 3, 4] });
    const p2 = Teams.generate('gen9randombattle', { seed: [5, 6, 7, 8] });
    expect(p1).toHaveLength(6);

    // The simulator accepts the legacy four-number seed at run time, but its types only declare the
    // string form. Casts like this one stay inside sim-adapter.
    type BattleSeed = ConstructorParameters<typeof Battle>[0]['seed'];
    const seed = [1, 2, 3, 4] as unknown as BattleSeed;
    const battle = new Battle({ formatid: 'gen9randombattle', seed });
    battle.setPlayer('p1', { name: 'P1', team: Teams.pack(p1) });
    battle.setPlayer('p2', { name: 'P2', team: Teams.pack(p2) });

    // Random Battle formats have no team preview, so the first request is a move request.
    expect(battle.requestState).toBe('move');
    expect(battle.turn).toBe(1);
  });
});
