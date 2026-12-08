// Compares the lines a real battle and a rebuilt one logged on the same turn. The same compare as sim-adapter's from-truth
// fidelity test (test/next-turn.ts there), copied because a test of one package does not import another package's test files.
import type { SideId } from '@battlelens/core';
import { requestOf } from '@battlelens/sim-adapter';
import type { PositionDescription, SimBattle } from '@battlelens/sim-adapter';

/** The hint the simulator prints (once per battle) the first time an Illusion user's level is hidden. */
export const ILLUSION_LEVEL_HINT = "|-hint|Illusion Level Mod is active, so this Pokémon's true level was hidden.";
const HERO_MESSAGE = /^\|-activate\|(p[12])[a-c]?: ([^|]*)\|ability: Zero to Hero$/;

export type Classification =
  | { readonly identical: true }
  | { readonly group: string }
  | { readonly unexplained: string; readonly lines: readonly [string | undefined, string | undefined] };

/** The idents (`p1: Name`) of the benched Palafin-Hero of each side that the description says has appeared. */
export function heroIdents(description: PositionDescription): string[] {
  const other: SideId = description.lookingSide === 'p1' ? 'p2' : 'p1';
  const idents: string[] = [];
  for (const [side, pokemon] of [
    [description.lookingSide, description.looking.team],
    [other, description.opposing.team],
  ] as const) {
    for (const p of pokemon) if (!p.active && p.appeared && p.species === 'Palafin-Hero') idents.push(`${side}: ${p.name}`);
  }
  return idents;
}

interface Kind {
  readonly name: string;
  readonly matches: (line: string | undefined, heroes: readonly string[]) => boolean;
  readonly from: 'either' | 'real';
}

const KINDS: readonly Kind[] = [
  { name: 'illusion-level-mod-hint', matches: (line) => line === ILLUSION_LEVEL_HINT, from: 'either' },
  {
    name: 'palafin-hero-message',
    matches: (line, heroes) => {
      const m = line === undefined ? null : HERO_MESSAGE.exec(line);
      return m !== null && heroes.includes(`${m[1]}: ${m[2]}`);
    },
    from: 'real',
  },
];

export function classify(want: readonly string[], got: readonly string[], heroes: readonly string[] = []): Classification {
  const w = [...want];
  const g = [...got];
  const asideKinds = new Set<string>();
  const surplus = new Map(
    KINDS.map((kind) => {
      const inWant = w.filter((l) => kind.matches(l, heroes)).length;
      const inGot = g.filter((l) => kind.matches(l, heroes)).length;
      return [kind.name, { want: inWant - inGot, got: inGot - inWant }];
    }),
  );
  for (let i = 0; i < Math.max(w.length, g.length); i++) {
    if (w[i] === g[i]) continue;
    const wantKind = KINDS.find((k) => k.matches(w[i], heroes) && (surplus.get(k.name)?.want ?? 0) > 0);
    const gotKind = KINDS.find((k) => k.from === 'either' && k.matches(g[i], heroes) && (surplus.get(k.name)?.got ?? 0) > 0);
    if (wantKind !== undefined) {
      w.splice(i--, 1);
      (surplus.get(wantKind.name) as { want: number }).want--;
      asideKinds.add(wantKind.name);
    } else if (gotKind !== undefined) {
      g.splice(i--, 1);
      (surplus.get(gotKind.name) as { got: number }).got--;
      asideKinds.add(gotKind.name);
    } else {
      return { unexplained: `log line ${i}: real ${JSON.stringify(w[i])}, rebuilt ${JSON.stringify(g[i])}`, lines: [w[i], g[i]] };
    }
  }
  return asideKinds.size > 0 ? { group: [...asideKinds].join('+') } : { identical: true };
}

export function withoutClock(log: readonly string[]): string[] {
  return log.filter((line) => !line.startsWith('|t:|'));
}

/** The request as parsed, or null; the request counter is the simulator's running number, so it is left out. */
export function requestWithoutCounter(battle: SimBattle, side: SideId): unknown {
  const text = requestOf(battle, side);
  if (text === null) return null;
  const request = JSON.parse(text) as Record<string, unknown>;
  delete request['rqid'];
  return request;
}
