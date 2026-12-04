import { IllegalChoiceError } from '@battlelens/core';
import { choose, create, logOf, statusOf } from '@battlelens/sim-adapter';
import { isInstance, messageOf } from './game.js';
import { choiceToAction, logHashOf } from './record.js';
import type { GameEvent, GameRecord } from './record.js';

/** What happened when one recorded event was submitted again, in the words of a record's `outcome`. */
function submit(battle: Parameters<typeof choose>[0], event: GameEvent): string {
  try {
    choose(battle, event.side, choiceToAction(event.choice));
    return 'accepted';
  } catch (error) {
    if (isInstance(error, IllegalChoiceError)) return `refused (${(error as IllegalChoiceError).reason})`;
    return `failed (${messageOf(error)})`;
  }
}

function recorded(event: GameEvent): string {
  if (event.outcome === 'refused') return `refused (${event.reason})`;
  if (event.outcome === 'failed') return `failed (${event.message})`;
  return 'accepted';
}

/**
 * Replays a record against the simulator and lists every way it differs; an empty list means it replays
 * (spec 6.9). It stops at the first event that ends differently (its outcome, or a refusal's reason, or a
 * failure's message), or whose choice text is not a choice; the final log hash, `ended`, winner and turn
 * count are then compared and every difference is listed. A compromised record is expected to end with
 * `ended: false` and winner `null`, as `playGame` records it. Errors from `create`, `statusOf` and `logOf`
 * propagate: the replay cannot run, which is not a difference.
 *
 * A record that was compromised by a failed final read of `statusOf` or `logOf` (decision 0021's turn-0 and
 * empty-log fallbacks) can only come from a faulty adapter; on the real simulator it replays with a log
 * hash or turn difference.
 */
export function replayGame(record: GameRecord): string[] {
  const battle = create({
    format: record.format,
    seed: record.seed,
    teams: { p1: record.teams.p1.packed, p2: record.teams.p2.packed },
  });
  for (const [index, event] of record.events.entries()) {
    const where = `event ${index} (${event.side} "${event.choice}")`;
    try {
      choiceToAction(event.choice);
    } catch (error) {
      return [`${where}: the choice text is not a choice: ${messageOf(error)}`];
    }
    const got = submit(battle, event);
    const want = recorded(event);
    if (got !== want) return [`${where}: recorded as ${want}, but it ended ${got}`];
  }
  const problems: string[] = [];
  const status = statusOf(battle);
  const hash = logHashOf(logOf(battle));
  if (hash !== record.logHash) problems.push(`log hash: recorded ${record.logHash}, replayed ${hash}`);
  const expected =
    record.compromised === null
      ? { ended: status.ended, winner: status.winner, turns: status.turn }
      : { ended: false, winner: null, turns: status.turn };
  if (record.result.ended !== expected.ended) {
    problems.push(`ended: recorded ${record.result.ended}, replayed ${expected.ended}`);
  }
  if (record.result.winner !== expected.winner) {
    problems.push(`winner: recorded ${String(record.result.winner)}, replayed ${String(expected.winner)}`);
  }
  if (record.result.turns !== expected.turns) {
    problems.push(`turns: recorded ${record.result.turns}, replayed ${expected.turns}`);
  }
  return problems;
}
