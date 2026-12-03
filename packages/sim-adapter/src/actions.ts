import type { Side } from 'pokemon-showdown';
import { SimulatorError, VIEWS } from '@battlelens/core';
import type { Action, SideId, View } from '@battlelens/core';
import { unwrap } from './handle.js';
import type { SimBattle } from './handle.js';

/**
 * An action the side may choose. `possiblyIllegal` appears only with `view: 'player'`: on switches
 * when the request says `maybeTrapped`, and on moves (Z-Moves excepted) when it says `maybeDisabled`.
 * The player cannot know whether the simulator will accept them.
 */
export type LegalAction = Action & { readonly possiblyIllegal?: true };

/** A request that asks for a choice: team preview, a move, or a forced switch. */
type SimRequest = Exclude<NonNullable<Side['activeRequest']>, { wait: true }>;
type TeamEntry = SimRequest['side']['pokemon'][number];

/** The request a side still has to answer, or `null` when it has none or is waiting. */
export function pendingRequest(side: Side): SimRequest | null {
  const request = side.activeRequest;
  return request && !request.wait ? request : null;
}

/** Switches to benched Pokémon: the healthy ones, or for Revival Blessing the fainted ones. */
function benchSwitches(team: readonly TeamEntry[], fainted: boolean): Action[] {
  const switches: Action[] = [];
  team.forEach((pokemon, index) => {
    if (pokemon.active) return;
    if (pokemon.condition.endsWith(' fnt') === fainted) switches.push({ kind: 'switch', slot: index + 1 });
  });
  return switches;
}

/**
 * Lists what `side` may choose at this decision point, from its pending request: moves in slot order
 * (each followed by its Mega, Ultra Burst and Tera variants), then Z-Moves, then switches. Empty when the side is
 * waiting or the battle has ended.
 *
 * With `view: 'omniscient'` a `maybeTrapped` or `maybeDisabled` request is resolved from the Pokémon's
 * real state, so nothing is listed that the simulator would refuse: no switch for a trapped Pokémon,
 * and no move that a hidden effect (Imprison) disables. With `view: 'player'` only the request is
 * read, and what the simulator may refuse carries `possiblyIllegal`.
 */
export function legalActions(battle: SimBattle, side: SideId, view: View): LegalAction[] {
  if (!VIEWS.includes(view)) throw new TypeError(`unknown view ${JSON.stringify(view)}`);
  const simSide = unwrap(battle).getSide(side);
  const request = pendingRequest(simSide);
  if (!request) return [];
  if (request.teamPreview) return [{ kind: 'default' }];

  const team = request.side.pokemon;
  if (request.forceSwitch) {
    // Revival Blessing reuses the forced-switch request but asks for a fainted teammate.
    return benchSwitches(team, team.some((pokemon) => pokemon.reviving));
  }

  const active = request.active[0];
  if (!active) throw new SimulatorError(`${side} has a move request without an active Pokémon`);
  for (const gimmick of ['canMegaEvoX', 'canMegaEvoY', 'canDynamax'] as const) {
    if (active[gimmick]) {
      throw new SimulatorError(`${side}'s request offers ${gimmick}, which an Action cannot express yet`);
    }
  }

  // With `maybeDisabled` the request lists a move as usable although a hidden effect disables it.
  const hidden = new Set<string>();
  if (view === 'omniscient' && active.maybeDisabled) {
    for (const slot of simSide.active[0]?.moveSlots ?? []) {
      if (slot.disabled === 'hidden') hidden.add(slot.id);
    }
  }
  const usable = active.moves.map((move) => !move.disabled && !hidden.has(move.id));
  const unsure: { possiblyIllegal?: true } = view === 'player' && active.maybeDisabled ? { possiblyIllegal: true } : {};

  const actions: LegalAction[] = [];
  if (hidden.size > 0 && !usable.includes(true)) {
    // No move is really usable, which the request does not show. The simulator then takes every listed
    // move as Struggle, and would drop a modifier.
    active.moves.forEach((_, index) => actions.push({ kind: 'move', slot: index + 1 }));
  } else {
    active.moves.forEach((_, index) => {
      if (!usable[index]) return;
      const slot = index + 1;
      actions.push({ kind: 'move', slot, ...unsure });
      if (active.canMegaEvo) actions.push({ kind: 'move', slot, modifier: 'mega', ...unsure });
      if (active.canUltraBurst) actions.push({ kind: 'move', slot, modifier: 'ultra', ...unsure });
      if (active.canTerastallize) actions.push({ kind: 'move', slot, modifier: 'terastallize', ...unsure });
    });
    // A Z-Move is not subject to a disabled base move, so it is listed from the request as it stands.
    if (Array.isArray(active.canZMove)) {
      active.canZMove.forEach((zMove: unknown, index: number) => {
        if (zMove) actions.push({ kind: 'move', slot: index + 1, modifier: 'zmove' });
      });
    }
  }

  if (active.trapped) return actions;
  const switches = benchSwitches(team, false);
  if (view === 'omniscient') {
    // `trapped` is true, false or 'hidden'. 'hidden' is a trap the request only reports as maybeTrapped.
    return simSide.active[0]?.trapped ? actions : [...actions, ...switches];
  }
  if (active.maybeTrapped) {
    return [...actions, ...switches.map((action): LegalAction => ({ ...action, possiblyIllegal: true }))];
  }
  return [...actions, ...switches];
}
