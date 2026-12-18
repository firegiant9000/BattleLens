// One check of the shape of a game record (STAGE3_SPEC 8, "Taken up in passing").
//
// A line of a games file is a GameRecord (packages/arena/src/record.ts). This checks that a parsed line has every field
// of that type, each of the type it declares, and nothing more: the values are not judged (a replay does that), and a
// field the type does not have is let through. A compromised record is a record like any other; `compromised` is either
// null or a Compromise, and both pass. Used by `inspect`; the review command reads the same files and uses it too.
//
// A line that fails is named in the message: `line 12: agents.p1.seed must be a number, got a string`.
import type { GameRecord } from '@battlelens/arena';

export class RecordShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecordShapeError';
  }
}

type Fail = (path: string, wanted: string, value: unknown) => never;

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'missing';
  if (Array.isArray(value)) return 'an array';
  const type = typeof value;
  return type === 'object' ? 'an object' : `a ${type}`;
}

const COMPROMISE_REASONS = [
  'agent-unlisted-action',
  'choice-refused',
  'calculator-error',
  'agent-error',
  'simulator-error',
  'stream-rewritten',
];
const SIDES = ['p1', 'p2'] as const;

/**
 * Checks one parsed line. `line` is the line's number in its file (from 1), only used in the message.
 * Returns the value as a GameRecord; throws RecordShapeError naming the line and the field.
 */
export function checkRecordShape(value: unknown, line: number): GameRecord {
  const fail: Fail = (path, wanted, found) => {
    const what = found === undefined ? 'missing' : `got ${describe(found)}`;
    throw new RecordShapeError(`line ${line}: ${path === '' ? 'the record' : path} must be ${wanted}, ${what}`);
  };
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const key = (path: string, name: string) => (path === '' ? name : `${path}.${name}`);
  const object = (parent: Record<string, unknown>, path: string, name: string): Record<string, unknown> => {
    const v = parent[name];
    if (!isObject(v)) fail(key(path, name), 'an object', v);
    return v as Record<string, unknown>;
  };
  const string = (parent: Record<string, unknown>, path: string, name: string): string => {
    const v = parent[name];
    if (typeof v !== 'string') fail(key(path, name), 'a string', v);
    return v as string;
  };
  const boolean = (parent: Record<string, unknown>, path: string, name: string): void => {
    if (typeof parent[name] !== 'boolean') fail(key(path, name), 'a boolean', parent[name]);
  };
  const number = (parent: Record<string, unknown>, path: string, name: string): number => {
    const v = parent[name];
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(key(path, name), 'a number', v);
    return v as number;
  };
  const oneOf = (parent: Record<string, unknown>, path: string, name: string, allowed: readonly unknown[]): void => {
    if (!allowed.includes(parent[name])) {
      fail(key(path, name), `one of ${allowed.map((a) => JSON.stringify(a)).join(', ')}`, parent[name]);
    }
  };
  const seed = (parent: Record<string, unknown>, path: string, name: string): void => {
    const v = parent[name];
    if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      fail(key(path, name), 'an array of four numbers', v);
    }
  };

  if (!isObject(value)) fail('', 'an object', value);
  const record = value as Record<string, unknown>;

  if (record['schema'] !== 1) fail('schema', '1', record['schema']);
  oneOf(record, '', 'label', ['player', 'oracle']);
  string(record, '', 'format');
  seed(record, '', 'seed');

  const teams = object(record, '', 'teams');
  const agents = object(record, '', 'agents');
  for (const side of SIDES) {
    const team = object(teams, 'teams', side);
    const teamPath = `teams.${side}`;
    string(team, teamPath, 'packed');
    const source = object(team, teamPath, 'source');
    oneOf(source, `${teamPath}.source`, 'kind', ['generated', 'fixture']);
    if (source['kind'] === 'generated') seed(source, `${teamPath}.source`, 'seed');
    else string(source, `${teamPath}.source`, 'id');

    const agent = object(agents, 'agents', side);
    const agentPath = `agents.${side}`;
    oneOf(agent, agentPath, 'kind', ['player', 'oracle']);
    string(agent, agentPath, 'id');
    string(agent, agentPath, 'version');
    object(agent, agentPath, 'settings');
    const datasets = agent['datasets'];
    if (!Array.isArray(datasets)) fail(`${agentPath}.datasets`, 'an array of strings', datasets);
    (datasets as unknown[]).forEach((d, i) => {
      if (typeof d !== 'string') fail(`${agentPath}.datasets[${i}]`, 'a string', d);
    });
    number(agent, agentPath, 'seed');
  }

  const pair = record['pair'];
  if (pair !== null) {
    const p = object(record, '', 'pair');
    const index = number(p, 'pair', 'index');
    if (!Number.isInteger(index)) fail('pair.index', 'an integer', index);
    oneOf(p, 'pair', 'game', [0, 1]);
  }

  const events = record['events'];
  if (!Array.isArray(events)) fail('events', 'an array', events);
  (events as unknown[]).forEach((event, i) => {
    const path = `events[${i}]`;
    if (!isObject(event)) fail(path, 'an object', event);
    const e = event as Record<string, unknown>;
    oneOf(e, path, 'side', SIDES);
    string(e, path, 'choice');
    oneOf(e, path, 'outcome', ['accepted', 'refused', 'failed']);
    if (e['outcome'] === 'refused') string(e, path, 'reason');
    if (e['outcome'] === 'failed') string(e, path, 'message');
  });

  const result = object(record, '', 'result');
  boolean(result, 'result', 'ended');
  oneOf(result, 'result', 'winner', ['p1', 'p2', 'tie', null]);
  number(result, 'result', 'turns');

  string(record, '', 'logHash');

  if (record['compromised'] !== null) {
    const c = object(record, '', 'compromised');
    oneOf(c, 'compromised', 'reason', COMPROMISE_REASONS);
    oneOf(c, 'compromised', 'side', [...SIDES, null]);
    string(c, 'compromised', 'message');
    if (c['detail'] !== null) string(c, 'compromised', 'detail');
  }

  const provenance = object(record, '', 'provenance');
  string(provenance, 'provenance', 'commit');
  boolean(provenance, 'provenance', 'dirty');
  string(provenance, 'provenance', 'node');
  const os = object(provenance, 'provenance', 'os');
  for (const name of ['platform', 'release', 'arch']) string(os, 'provenance.os', name);
  const packages = object(provenance, 'provenance', 'packages');
  for (const name of Object.keys(packages)) string(packages, 'provenance.packages', name);

  return value as unknown as GameRecord;
}

/** Parses one line of a games file and checks it. `line` is its number in the file, from 1. */
export function parseRecordLine(text: string, line: number): GameRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new RecordShapeError(`line ${line}: not JSON (${(error as Error).message})`);
  }
  return checkRecordShape(value, line);
}
