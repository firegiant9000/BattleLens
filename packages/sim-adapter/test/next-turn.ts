import type { SideId } from '@battlelens/core';
import { logOf, rebuild, restore, snapshot, statusOf, step, requestOf } from '@battlelens/sim-adapter';
import type { PositionDescription, SimBattle } from '@battlelens/sim-adapter';
import { mulberry32, randomActions } from '@battlelens/testkit';

/** The hint the simulator prints (once per battle) the first time an Illusion user's level is hidden (abilities.js, Illusion). */
export const ILLUSION_LEVEL_HINT = "|-hint|Illusion Level Mod is active, so this Pokémon's true level was hidden.";
/** The line a Palafin prints when it comes back in as Hero (abilities.js, Zero to Hero). */
const HERO_MESSAGE = /^\|-activate\|(p[12])[a-c]?: ([^|]*)\|ability: Zero to Hero$/;

/** What `classify` returns: the logs are identical, differ only by a named group of lines, or differ in a way nothing explains. */
export type Classification =
  | { readonly identical: true }
  | { readonly group: string }
  | { readonly unexplained: string; /** The first differing pair of lines (real, rebuilt); absent for a request difference. */ readonly lines?: readonly [string | undefined, string | undefined] };

/** The idents (`p1: Name`) of the benched Palafin-Hero of each side that the description says has appeared: the only ones whose Hero line may be set aside. */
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
  /** `real`: only the real log may hold more of this kind than the rebuilt one. */
  readonly from: 'either' | 'real';
}

/**
 * Differences a description cannot carry, each named: a line of one kind in one log more than in the other.
 * - `illusion-level-mod-hint`: `battle.hints` is a per-battle set and that hint prints the first time only.
 * - `palafin-hero-message`: a benched Palafin-Hero that has not been back in as Hero has its message flag reset in the real battle;
 *   only for a described benched Palafin-Hero of that side with `appeared` set, and only from the real log.
 */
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

/**
 * Compares the lines the real battle logged on the next turn (`want`) with the rebuilt one's (`got`), clock lines already left out.
 * `heroes` is `heroIdents(description)`.
 */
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

/**
 * Plays the same next turn on a copy of the real battle and on the rebuilt one (`rebuilt`, or `rebuild(description)`), and classifies
 * the lines each logged and both sides' requests afterwards.
 */
export function nextTurn(real: SimBattle, description: PositionDescription, looking: SideId, game: number, rebuilt: SimBattle = rebuild(description)): Classification {
  const copy = restore(snapshot(real));
  const before = { copy: logOf(copy).length, rebuilt: logOf(rebuilt).length };
  const actions = randomActions(copy, mulberry32(game * 101 + statusOf(copy).turn));
  step(copy, actions);
  step(rebuilt, actions);
  const want = withoutClock(logOf(copy).slice(before.copy));
  const got = withoutClock(logOf(rebuilt).slice(before.rebuilt));
  const result = classify(want, got, heroIdents(description));
  if ('unexplained' in result) return result;
  for (const side of [looking, looking === 'p1' ? 'p2' : 'p1'] as const) {
    const wantRequest = JSON.stringify(requestWithoutCounter(copy, side));
    const gotRequest = JSON.stringify(requestWithoutCounter(rebuilt, side));
    if (wantRequest !== gotRequest) {
      return { unexplained: `${side === looking ? 'request' : 'opposing request'}: real ${wantRequest}, rebuilt ${gotRequest}` };
    }
  }
  return result;
}
