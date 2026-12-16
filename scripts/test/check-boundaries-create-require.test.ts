import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'check-boundaries.mjs');

// The violating source texts live inside strings, so the check of the real repository does not see them.
let base: string;

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), 'battlelens-create-require-'));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** Runs the check on a temporary root holding one source file in the package of the player-view agents. */
function check(name: string, source: string) {
  const root = path.join(base, name);
  const dir = path.join(root, 'packages', 'reasoning-agents', 'src');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'x.ts'), source);
  return spawnSync(process.execPath, [script, root], { encoding: 'utf8', shell: false });
}

it('refuses the simulator loaded through createRequire in a player-view package, as it refuses the import', () => {
  const imported = check('static', "import * as ps from 'pokemon-showdown';\nexport const x = ps;\n");
  expect(imported.status).toBe(1);

  const required = check(
    'create-require',
    "import { createRequire } from 'node:module';\nexport const ps = createRequire(import.meta.url)('pokemon-showdown');\n",
  );
  expect(required.status).toBe(1);
  expect(required.stdout).toContain('CREATE-REQUIRE');
});

it('refuses createRequire through an alias, a namespace and a string key', () => {
  const alias = check(
    'alias',
    "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nexport const ps = req('pokemon-showdown');\n",
  );
  expect(alias.status).toBe(1);
  expect(alias.stdout).toContain('CREATE-REQUIRE');

  const namespace = check('namespace', "import * as m from 'node:module';\nexport const r = m.createRequire(import.meta.url);\n");
  expect(namespace.status).toBe(1);

  const key = check('key', "import * as m from 'node:module';\nexport const r = m['createRequire'](import.meta.url);\n");
  expect(key.status).toBe(1);
});

const bypasses: Array<[string, string]> = [
  ['escaped-identifier', "import * as m from 'node:module';\nexport const ps = m.create\\u0052equire(import.meta.url)('pokemon-showdown');\n"],
  ['escaped-key', "const m: any = {};\nexport const r = m['create\\u0052equire'];\n"],
  ['namespace-import-only', "import * as M from 'node:module';\nexport const x = M;\n"],
  ['default-import', "import M from 'module';\nexport const x = M;\n"],
  ['get-builtin-module', "export const m = process.getBuiltinModule('module');\n"],
  ['escaped-specifier', "import * as M from 'node:\\u006dodule';\nexport const x = M;\n"],
  ['template-escaped-specifier', "export const m = await import(`node:\\u006dodule`);\n"],
  ['template-plain-specifier', "export const m = await import(`node:module`);\n"],
  ['export-star', "export * from 'node:module';\n"],
  ['require-module', "declare const require: any;\nexport const m = require('node:module');\n"],
];

for (const [name, source] of bypasses) {
  it(`refuses the bypass ${name}`, () => {
    const result = check(name, source);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('CREATE-REQUIRE');
  });
}

it('decodes escapes in a forbidden third-party specifier', () => {
  const result = check('escaped-third-party', "import * as ps from 'pokemon-\\u0073howdown';\nexport const x = ps;\n");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('THIRD-PARTY');
});

it('decodes escapes in a template specifier for the third-party rule', () => {
  const result = check('template-third-party', "export const m = await import(`pokemon-\\u0073howdown`);\n");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('THIRD-PARTY');
});

it('does not decode an escaped backslash', () => {
  const str = check('escaped-backslash-str', "export const m = await import('node:\\\\u006dodule');\n");
  expect(str.stdout).not.toContain('CREATE-REQUIRE');
  const tpl = check('escaped-backslash-tpl', "export const m = await import(`node:\\\\u006dodule`);\n");
  expect(tpl.stdout).not.toContain('CREATE-REQUIRE');
});

it('does not crash on malformed escapes', () => {
  const sources = [
    "export const a = 'x\\u12y';\nexport const b = `x\\u12y`;\n",
    "export const a = '\\u{110000}';\nexport const b = `\\u{110000}`;\n",
    "export const a = '\\xZ';\nexport const b = `\\xZ`;\nexport const \\u12 = 1;\n",
  ];
  sources.forEach((source, n) => {
    const result = check(`malformed-${n}`, source);
    expect(result.error).toBeUndefined();
    expect([0, 1]).toContain(result.status);
    expect(result.stderr).toBe('');
  });
});

it('does not flag createRequire in a comment or in a test folder', () => {
  const comment = check('comment', "// createRequire is not used here\nexport const x = 1;\n");
  expect(comment.status).toBe(0);

  const root = path.join(base, 'in-test');
  const dir = path.join(root, 'packages', 'reasoning-agents', 'test');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'x.ts'), "import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);\n");
  expect(spawnSync(process.execPath, [script, root], { encoding: 'utf8', shell: false }).status).toBe(0);
});
