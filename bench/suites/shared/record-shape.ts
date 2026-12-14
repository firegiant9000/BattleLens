// Stub: replaced by the real check in the next commit.
import type { GameRecord } from '@battlelens/arena';

export class RecordShapeError extends Error {}

export function checkRecordShape(value: unknown, _line: number): GameRecord {
  return value as GameRecord;
}

export function parseRecordLine(text: string, _line: number): GameRecord {
  return JSON.parse(text) as GameRecord;
}
