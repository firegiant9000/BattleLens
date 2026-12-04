import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { actionToChoice } from '@battlelens/core';
import type { Action, MoveModifier, ResultManifest } from '@battlelens/core';
import { choiceToAction, logHashOf, provenanceOf, sameAction } from '../src/index.js';

const MODIFIERS: readonly MoveModifier[] = ['mega', 'zmove', 'ultra', 'terastallize'];
const ALL: Action[] = [{ kind: 'default' }];
for (const slot of [1, 2, 3, 4]) {
  ALL.push({ kind: 'move', slot });
  for (const modifier of MODIFIERS) ALL.push({ kind: 'move', slot, modifier });
}
for (const slot of [1, 2, 3, 4, 5, 6]) ALL.push({ kind: 'switch', slot });

const MANIFEST: ResultManifest = {
  createdAt: '2026-01-01T00:00:00.000Z',
  command: ['x'],
  seeds: { a: [1, 2, 3, 4] },
  git: { commit: 'abc', dirty: true },
  os: { platform: 'p', release: 'r', arch: 'a' },
  cpu: { model: 'm', logicalCores: 4 },
  node: 'v1',
  packages: { '@pkmn/sim': '1.0.0' },
};

describe('record helpers', () => {
  it('hashes the log without its |t:| lines', () => {
    expect(logHashOf(['a', '|t:|1700000000', 'b'])).toBe(createHash('sha256').update('a\nb').digest('hex'));
  });

  it('choiceToAction undoes actionToChoice for every action', () => {
    for (const action of ALL) expect(choiceToAction(actionToChoice(action))).toEqual(action);
    for (const bad of ['', 'move', 'move 0', 'move 1 dynamax', 'switch x', 'pass', 'move 1 mega extra', ' default', 'move 01', 'switch 1 mega', 'move 99999999999999999999999']) {
      expect(() => choiceToAction(bad)).toThrow(TypeError);
    }
  });

  it('sameAction ignores possiblyIllegal and nothing else', () => {
    expect(sameAction({ kind: 'move', slot: 1 }, { kind: 'move', slot: 1, possiblyIllegal: true } as Action)).toBe(true);
    expect(sameAction({ kind: 'move', slot: 1 }, { kind: 'move', slot: 2 })).toBe(false);
    expect(sameAction({ kind: 'move', slot: 1 }, { kind: 'switch', slot: 1 })).toBe(false);
    expect(sameAction({ kind: 'move', slot: 1 }, { kind: 'move', slot: 1, modifier: 'mega' })).toBe(false);
    expect(sameAction({ kind: 'move', slot: 1, modifier: 'mega' }, { kind: 'move', slot: 1, modifier: 'zmove' })).toBe(false);
    expect(sameAction({ kind: 'default' }, { kind: 'default' })).toBe(true);
    expect(sameAction({ kind: 'default' }, { kind: 'switch', slot: 1 })).toBe(false);
  });

  it('provenanceOf keeps commit, dirty, node, os and packages only', () => {
    const provenance = provenanceOf(MANIFEST);
    expect(Object.keys(provenance).sort()).toEqual(['commit', 'dirty', 'node', 'os', 'packages']);
    expect(provenance).toEqual({
      commit: 'abc',
      dirty: true,
      node: 'v1',
      os: { platform: 'p', release: 'r', arch: 'a' },
      packages: { '@pkmn/sim': '1.0.0' },
    });
  });
});
