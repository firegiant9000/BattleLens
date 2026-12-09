// Seeded gen9randombattle games, played at random, with the player's view of each side at each request.
import { toFormatId } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { playerObservation } from '@battlelens/arena';
import type { SideStream } from '@battlelens/arena';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView } from '@battlelens/player-view';
import { create, generateTeam, isDeadEnd, requestOf, step, truthOf } from '@battlelens/sim-adapter';
import type { PositionSet } from '@battlelens/sim-adapter';
import { mulberry32, randomActions, seed4 } from '@battlelens/testkit';

export const FORMAT = toFormatId('gen9randombattle');

export interface Position {
  readonly game: number;
  readonly view: PlayerView;
  /** The set of each opposing Pokémon the view tracks, in the tracked order, read from the truth by name. */
  readonly sets: readonly PositionSet[];
  /** The other side was at an ordinary move request too, and the battle is not a dead end. */
  readonly bothMove: boolean;
}

/** The teams of game `g`, as `play` builds them. */
export function teamsOf(g: number): { p1: string; p2: string } {
  return { p1: generateTeam(FORMAT, seed4(32000 + g)), p2: generateTeam(FORMAT, seed4(33000 + g)) };
}

/** Plays `games` games (from game `from`) of at most `turns` turns each and returns the view of each side at each request. */
export function play(games: number, turns: number, from = 0): Position[] {
  const out: Position[] = [];
  for (let g = from; g < from + games; g++) {
    const battle = create({
      format: FORMAT,
      seed: seed4(31000 + g),
      teams: teamsOf(g),
    });
    const random = mulberry32(4321 + g);
    const sides: SideId[] = ['p1', 'p2'];
    const streams: Record<SideId, SideStream> = { p1: { handed: [] }, p2: { handed: [] } };
    const views = {
      p1: createPlayerView({ format: FORMAT, side: 'p1', seed: 1 }),
      p2: createPlayerView({ format: FORMAT, side: 'p2', seed: 2 }),
    };
    for (let t = 0; t < turns; t++) {
      const now: Position[] = [];
      for (const side of sides) {
        if (requestOf(battle, side) === null) continue;
        const view = views[side](playerObservation(battle, FORMAT, side, streams[side], null));
        const foe: SideId = side === 'p1' ? 'p2' : 'p1';
        const truth = truthOf(battle).sides[foe].team;
        const sets = view.tracked.sides[foe].team.map((p) => {
          const found = truth.find((x) => x.name === p.name);
          if (found === undefined) throw new Error(`no Pokemon named ${p.name} on ${foe}`);
          return found.created;
        });
        now.push({ game: g, view, sets, bothMove: false });
      }
      if (now.length === 0) break;
      const both = now.length === 2 && now.every((p) => p.view.requestKind === 'move') && !isDeadEnd(battle);
      for (const p of now) out.push({ ...p, bothMove: both });
      if (isDeadEnd(battle)) break;
      step(battle, randomActions(battle, random));
    }
  }
  return out;
}
