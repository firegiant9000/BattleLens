import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENTS_MODULE_IDS, isAgentsModuleId, loadAgentsModule } from '../suites/shared/agents-modules.js';

// The production table holds no test fixture (this file never registers one).
describe('agents modules: the production table', () => {
  it('lists no test id, and its error text names none', async () => {
    expect(AGENTS_MODULE_IDS).not.toContain('match-runner-test');
    expect(isAgentsModuleId('match-runner-test')).toBe(false);
    const error = await loadAgentsModule('match-runner-test').then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(error!.message.split('the known ids are')[1] ?? '').not.toContain('match-runner-test');
  });

  it('nothing under bench/suites imports from bench/test', () => {
    const dir = fileURLToPath(new URL('../suites/', import.meta.url));
    const offenders = (readdirSync(dir, { recursive: true }) as string[])
      .filter((f) => /\.(ts|mts|mjs|js)$/.test(f))
      .filter((f) => /(?:from|import\s*\()\s*['"][^'"]*\/test\//.test(readFileSync(join(dir, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
