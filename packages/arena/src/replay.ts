import { IllegalChoiceError } from '@battlelens/core';
import { getFormat } from '@battlelens/formats';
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

/** The recorded outcome in the same words as `submit`, or null when the record's outcome is none of the three. */
function recorded(event: GameEvent): string | null {
  if (event.outcome === 'refused') return `refused (${event.reason})`;
  if (event.outcome === 'failed') return `failed (${event.message})`;
  return event.outcome === 'accepted' ? 'accepted' : null;
}

/** Spec 6.9's shape rules for the events of a record, checked whatever the simulator does. */
function structuralProblems(record: GameRecord): string[] {
  const problems: string[] = [];
  const { events, compromised } = record;
  const last = events.length - 1;
  if (compromised?.reason === 'choice-refused') {
    const event = events[last];
    if (event === undefined || event.outcome !== 'refused' || event.side !== compromised.side) {
      problems.push(
        `compromised as choice-refused for ${String(compromised.side)}, but the last event is not a refused event of that side`,
      );
    }
  }
  for (const [index, event] of events.entries()) {
    if (event.outcome !== 'failed') continue;
    if (index !== last) problems.push(`event ${index} is failed but is not the last event`);
    else if (compromised?.reason !== 'simulator-error') {
      problems.push(`event ${index} is failed but the record is not compromised as simulator-error`);
    }
  }
  // After a refusal `playGame` asks the same side again at once, or stops the game: a refused event that
  // is not last is followed by an event of its own side, and a side's choice is never refused twice
  // before one of its choices is accepted. Refusals leave no trace in the log, so these rules are the only
  // check on an added refusal; a removed one cannot be detected.
  const refusedSince: Record<string, Set<string>> = {};
  for (const [index, event] of events.entries()) {
    if (event.outcome !== 'refused') {
      if (event.outcome === 'accepted') delete refusedSince[event.side];
      continue;
    }
    const next = events[index + 1];
    if (next !== undefined && next.side !== event.side) {
      problems.push(`event ${index} is refused but is not followed by an event of ${event.side}`);
    }
    const seen = (refusedSince[event.side] ??= new Set());
    if (seen.has(event.choice)) {
      problems.push(`event ${index} (${event.side} "${event.choice}") is refused again before any choice of that side was accepted`);
    }
    seen.add(event.choice);
  }
  return problems;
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
 *
 * Before replaying, two structural rules of spec 6.9 are checked and reported with everything else: a record
 * compromised as `choice-refused` must end with a refused event of the compromised side, and a `failed`
 * event may only be the last event of a record compromised as `simulator-error`. Nothing is required of
 * the other reasons: an `agent-unlisted-action` after a re-ask legitimately ends with a refused event, and a
 * `simulator-error` can arise before any submission. Two more rules follow from how `playGame` re-asks:
 * a refused event that is not last is followed by an event of its own side, and a side's choice is not
 * refused twice before one of its choices is accepted. A refusal puts nothing in the log, so a refused
 * event removed from a record still replays with no difference; that is a limit of replay.
 */
export function replayGame(record: GameRecord): string[] {
  getFormat(record.format);
  const battle = create({
    format: record.format,
    seed: record.seed,
    teams: { p1: record.teams.p1.packed, p2: record.teams.p2.packed },
  });
  const problems: string[] = structuralProblems(record);
  for (const [index, event] of record.events.entries()) {
    const where = `event ${index} (${event.side} "${event.choice}")`;
    try {
      choiceToAction(event.choice);
    } catch (error) {
      return [...problems, `${where}: the choice text is not a choice: ${messageOf(error)}`];
    }
    const want = recorded(event);
    if (want === null) {
      return [...problems, `${where}: the recorded outcome ${JSON.stringify(event.outcome)} is not accepted, refused or failed`];
    }
    const got = submit(battle, event);
    if (got !== want) return [...problems, `${where}: recorded as ${want}, but it ended ${got}`];
  }
  const status = statusOf(battle);
  const hash = logHashOf(logOf(battle));
  if (hash !== record.logHash) problems.push(`log hash: recorded ${record.logHash}, replayed ${hash}`);
  const expected =
    record.compromised === null
      ? { ended: status.ended, winner: status.winner, turns: status.turn }
      : { ended: false, winner: null, turns: status.turn };
  // `playGame` never writes a record that is not compromised yet not ended, nor a compromised one that ended.
  if (record.compromised === null && !status.ended) {
    problems.push('the record is not compromised but the replayed battle has not ended');
  }
  if (record.compromised !== null && status.ended) {
    problems.push('the record is compromised but the replayed battle has ended');
  }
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
