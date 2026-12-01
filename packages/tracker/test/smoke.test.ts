import { describe, expect, it } from 'vitest';
import { Battle } from '@pkmn/client';
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import { Protocol } from '@pkmn/protocol';

describe('pinned protocol client (smoke)', () => {
  it('applies a parsed protocol line to a client battle', () => {
    const battle = new Battle(new Generations(Dex, (d) => !!d.exists));
    const { args, kwArgs } = Protocol.parseBattleLine('|turn|3');
    expect(args[0]).toBe('turn');
    battle.add(args, kwArgs);
    expect(battle.turn).toBe(3);
  });
});
