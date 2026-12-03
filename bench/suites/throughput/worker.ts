// One worker process of the throughput benchmark.
// Usage: node --import tsx bench/suites/throughput/worker.ts '{"format":"gen9randombattle","seeds":[1000,1001]}'
// Prints one line of JSON, { record, errors }, and exits 0 even when errors is not empty: the parent decides.
// A missing or malformed job exits 2 with a message on stderr and nothing on stdout.
import { toFormatId } from '@battlelens/core';
import { measurePlayouts, teamsFor } from './measure.js';

function badJob(message: string): never {
  process.stderr.write(`worker: ${message}\n`);
  process.exit(2);
}

function parseJob(text: string | undefined): { format: string; seeds: number[] } {
  if (text === undefined) return badJob('expected one argument, the job as JSON');
  let job: unknown;
  try {
    job = JSON.parse(text);
  } catch (error) {
    return badJob(`the job is not JSON: ${(error as Error).message}`);
  }
  if (typeof job !== 'object' || job === null) return badJob('the job must be a JSON object');
  const { format, seeds } = job as { format?: unknown; seeds?: unknown };
  if (typeof format !== 'string' || format === '') return badJob('job.format must be a non-empty string');
  if (!Array.isArray(seeds) || !seeds.every((seed) => Number.isInteger(seed))) {
    return badJob('job.seeds must be an array of integers');
  }
  return { format, seeds: seeds as number[] };
}

function messageOf(error: Error): string {
  const cause = error.cause instanceof Error ? error.cause.message : undefined;
  return cause === undefined || error.message.includes(cause) ? error.message : `${error.message} (cause: ${cause})`;
}

const job = parseJob(process.argv[2]);
let format;
let teams;
try {
  // Both throw for a format name or a format the benchmark has no teams for: that is a bad job, not a crash.
  format = toFormatId(job.format);
  teams = teamsFor(format);
} catch (error) {
  badJob(`job.format '${job.format}' is not usable: ${(error as Error).message}`);
}
const result = measurePlayouts({ format, teams, seeds: job.seeds });
process.stdout.write(`${JSON.stringify({ record: result.record, errors: result.errors.map(messageOf) })}\n`);
