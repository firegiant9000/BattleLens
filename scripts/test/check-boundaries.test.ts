import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'check-boundaries.mjs');

// Every violating source text below lives inside a string, so the check of the real repository (which scans
// this file) must not see it. That is part of what these tests prove.
let base: string;

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), 'battlelens-boundaries-'));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', shell: false });
  return { status: r.status, out: r.stdout, err: r.stderr, output: r.stdout + r.stderr };
}

let counter = 0;

/** Writes the files under a fresh temporary root, with an empty packages/ folder, and returns the root. */
function makeTree(files: Record<string, string>): string {
  const root = path.join(base, `t${counter++}`);
  mkdirSync(path.join(root, 'packages'), { recursive: true });
  for (const [rel, source] of Object.entries(files)) {
    const full = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, source);
  }
  return root;
}

function check(files: Record<string, string>) {
  return run(makeTree(files));
}

const lines = (...parts: string[]) => parts.join('\n');

function expectFlag(files: Record<string, string>, rule: string, where: string) {
  const r = check(files);
  expect(r.out).toContain(`  ${rule}  ${where}  `);
  expect(r.status).toBe(1);
}

function expectPass(files: Record<string, string>) {
  const r = check(files);
  expect(r.out).toMatch(/^check-boundaries: OK, \d+ files checked/);
  expect(r.status).toBe(0);
}

describe('the real repository', () => {
  it('passes', () => {
    const r = run();
    expect(r.out).toMatch(/^check-boundaries: OK, \d+ files checked/);
    expect(r.status).toBe(0);
  });

  it('has the two imports the rules must allow', () => {
    const battle = readFileSync(path.join(repoRoot, 'packages', 'sim-adapter', 'src', 'battle.ts'), 'utf8');
    expect(battle).toContain("'pokemon-showdown/dist/sim/battle.js'");
    const srcDir = path.join(repoRoot, 'packages', 'testkit', 'src');
    const all = readdirSync(srcDir)
      .map((f) => readFileSync(path.join(srcDir, f), 'utf8'))
      .join('\n');
    for (const name of ['sim-adapter', 'calc-adapter', 'tracker']) expect(all).toContain(`'@battlelens/${name}'`);
  });
});

describe('THIRD-PARTY', () => {
  it('flags pokemon-showdown in testkit src', () => {
    expectFlag({ 'packages/testkit/src/x.ts': "import { Dex } from 'pokemon-showdown';\n" }, 'THIRD-PARTY', 'packages/testkit/src/x.ts:1');
  });
  it('flags a pokemon-showdown subpath in tracker src', () => {
    expectFlag({ 'packages/tracker/src/x.ts': "import b from 'pokemon-showdown/dist/sim/battle.js';\n" }, 'THIRD-PARTY', 'packages/tracker/src/x.ts:1');
  });
  it('allows pokemon-showdown in sim-adapter src and test', () => {
    expectPass({
      'packages/sim-adapter/src/x.ts': "import b from 'pokemon-showdown/dist/sim/battle.js';\n",
      'packages/sim-adapter/test/x.test.ts': "import { Dex } from 'pokemon-showdown';\n",
    });
  });
  it('flags @smogon/calc in a bench suite', () => {
    expectFlag({ 'bench/suites/x/run.ts': "import { calculate } from '@smogon/calc';\n" }, 'THIRD-PARTY', 'bench/suites/x/run.ts:1');
  });
  it('allows @smogon/calc in calc-adapter only', () => {
    expectPass({ 'packages/calc-adapter/src/x.ts': "import { calculate } from '@smogon/calc';\n" });
    expectFlag({ 'packages/core/src/x.ts': "import { calculate } from '@smogon/calc/dist/index.js';\n" }, 'THIRD-PARTY', 'packages/core/src/x.ts:1');
  });
  it('flags @pkmn/dex in sim-adapter src and allows it in tracker src', () => {
    expectFlag({ 'packages/sim-adapter/src/x.ts': "import { Dex } from '@pkmn/dex';\n" }, 'THIRD-PARTY', 'packages/sim-adapter/src/x.ts:1');
    expectPass({ 'packages/tracker/src/x.ts': "import { Dex } from '@pkmn/dex';\n" });
  });
  it('flags a type-only import', () => {
    expectFlag({ 'packages/core/src/x.ts': "import type { Dex } from '@pkmn/dex';\n" }, 'THIRD-PARTY', 'packages/core/src/x.ts:1');
  });
  it.each([
    ['export { a } from', "export { a } from 'pokemon-showdown';"],
    ['export type { A } from', "export type { A } from 'pokemon-showdown';"],
    ['export * from', "export * from 'pokemon-showdown';"],
    ['side-effect import', "import 'pokemon-showdown';"],
    ['import()', "const m = await import('pokemon-showdown');"],
    ['require()', "const m = require('pokemon-showdown');"],
  ])('flags %s', (_name, source) => {
    expectFlag({ 'packages/core/src/x.ts': `${source}\n` }, 'THIRD-PARTY', 'packages/core/src/x.ts:1');
  });
});

describe('PACKAGE-IMPORT', () => {
  it('flags tracker src importing sim-adapter', () => {
    expectFlag({ 'packages/tracker/src/x.ts': "import { create } from '@battlelens/sim-adapter';\n" }, 'PACKAGE-IMPORT', 'packages/tracker/src/x.ts:1');
  });
  it('flags core src importing formats', () => {
    expectFlag({ 'packages/core/src/x.ts': "import { f } from '@battlelens/formats';\n" }, 'PACKAGE-IMPORT', 'packages/core/src/x.ts:1');
  });
  // Twelve checker processes in one test: about 5 s on a busy Windows machine, so the default limit is too tight.
  it('flags any src importing testkit', () => {
    for (const name of ['core', 'formats', 'sim-adapter', 'calc-adapter', 'tracker', 'agents', 'arena', 'oracle-agents', 'player-view', 'reasoning-agents', 'beliefs', 'payoff']) {
      expectFlag({ [`packages/${name}/src/x.ts`]: "import { t } from '@battlelens/testkit';\n" }, 'PACKAGE-IMPORT', `packages/${name}/src/x.ts:1`);
    }
  }, 30_000);
  it('flags payoff src importing the calculator, the arena, testkit, the tracker, beliefs or an agents package', () => {
    for (const name of ['calc-adapter', 'arena', 'testkit', 'tracker', 'beliefs', 'agents', 'reasoning-agents', 'oracle-agents']) {
      expectFlag({ 'packages/payoff/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/payoff/src/x.ts:1');
    }
  });
  it('allows payoff src to import core, player-view and sim-adapter', () => {
    expectPass({
      'packages/payoff/src/x.ts': lines("import { e } from '@battlelens/core';", "import { v } from '@battlelens/player-view';", "import { rebuild } from '@battlelens/sim-adapter';"),
    });
  });
  it('flags beliefs src importing the simulator, the calculator, the tracker, the arena or testkit', () => {
    for (const name of ['sim-adapter', 'calc-adapter', 'tracker', 'arena', 'testkit']) {
      expectFlag({ 'packages/beliefs/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/beliefs/src/x.ts:1');
    }
  });
  it('allows beliefs src to import core and player-view', () => {
    expectPass({
      'packages/beliefs/src/x.ts': lines("import { e } from '@battlelens/core';", "import { v } from '@battlelens/player-view';"),
    });
  });
  it('flags reasoning-agents src importing the simulator, the arena, testkit, the tracker or another agents package', () => {
    for (const name of ['sim-adapter', 'arena', 'testkit', 'tracker', 'formats', 'agents', 'oracle-agents']) {
      expectFlag({ 'packages/reasoning-agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/reasoning-agents/src/x.ts:1');
    }
  });
  it('flags player-view src importing an adapter of the simulator or the calculator', () => {
    for (const name of ['sim-adapter', 'calc-adapter', 'arena', 'formats', 'agents', 'oracle-agents']) {
      expectFlag({ 'packages/player-view/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/player-view/src/x.ts:1');
    }
  });
  it('allows player-view src to import core and tracker', () => {
    expectPass({
      'packages/player-view/src/x.ts': lines("import { e } from '@battlelens/core';", "import { t } from '@battlelens/tracker';"),
    });
  });
  it('flags agents src importing anything but core', () => {
    for (const name of ['sim-adapter', 'calc-adapter', 'tracker', 'formats', 'arena', 'oracle-agents']) {
      expectFlag({ 'packages/agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/agents/src/x.ts:1');
    }
  });
  it('flags oracle-agents src importing tracker, formats or agents', () => {
    for (const name of ['tracker', 'formats', 'agents']) {
      expectFlag({ 'packages/oracle-agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/oracle-agents/src/x.ts:1');
    }
  });
  it('flags arena src importing calc-adapter, tracker, agents, oracle-agents or testkit', () => {
    for (const name of ['calc-adapter', 'tracker', 'agents', 'oracle-agents', 'testkit']) {
      expectFlag({ 'packages/arena/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/arena/src/x.ts:1');
    }
  });
  it('flags oracle-agents src importing tracker, agents or testkit', () => {
    for (const name of ['tracker', 'agents', 'testkit']) {
      expectFlag({ 'packages/oracle-agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/oracle-agents/src/x.ts:1');
    }
  });
  it('allows arena src to import core, formats and sim-adapter', () => {
    expectPass({
      'packages/arena/src/x.ts': lines("import a from '@battlelens/core';", "import b from '@battlelens/formats';", "import c from '@battlelens/sim-adapter';"),
    });
  });
  it('allows oracle-agents src to import core, sim-adapter, calc-adapter and arena', () => {
    expectPass({
      'packages/oracle-agents/src/x.ts': lines(
        "import a from '@battlelens/core';",
        "import b from '@battlelens/sim-adapter';",
        "import c from '@battlelens/calc-adapter';",
        "import d from '@battlelens/arena';",
      ),
    });
  });
  it('allows oracle-agents src to import player-view and payoff', () => {
    expectPass({
      'packages/oracle-agents/src/x.ts': lines("import a from '@battlelens/player-view';", "import b from '@battlelens/payoff';"),
    });
  });
  it('flags oracle-agents src importing tracker, agents, testkit, beliefs or reasoning-agents', () => {
    for (const name of ['tracker', 'agents', 'testkit', 'beliefs', 'reasoning-agents']) {
      expectFlag({ 'packages/oracle-agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/oracle-agents/src/x.ts:1');
    }
  });
  it('allows testkit src to import the adapters, the tracker and core', () => {
    expectPass({
      'packages/testkit/src/x.ts': lines(
        "import a from '@battlelens/sim-adapter';",
        "import b from '@battlelens/calc-adapter';",
        "import c from '@battlelens/tracker';",
        "import d from '@battlelens/core';",
      ),
    });
  });
  it('allows a tracker test to import sim-adapter and testkit', () => {
    expectPass({
      'packages/tracker/test/x.test.ts': lines("import a from '@battlelens/sim-adapter';", "import b from '@battlelens/testkit';"),
    });
  });
  it('allows a package to import core', () => {
    expectPass({ 'packages/tracker/src/x.ts': "import { e } from '@battlelens/core';\n" });
  });
});

describe('SYMBOL-IMPORT', () => {
  const SIM = "'@battlelens/sim-adapter'";
  const file = 'packages/payoff/src/x.ts';
  const pass = (source: string, f = file) => expectPass({ [f]: `${source}\n` });
  const flag = (source: string, where = `${file}:1`) => expectFlag({ [file]: `${source}\n` }, 'SYMBOL-IMPORT', where);

  it('passes the eight allowed names in one import', () => {
    pass(`import { rebuild, choose, legalActions, statusOf, truthOf, requestOf, moveInfo, speciesInfo } from ${SIM};`);
  });
  it('passes type-only forms with any names', () => {
    pass(`import type { SimBattle, PositionSet } from ${SIM};`);
    pass(`import { rebuild, type SimBattle } from ${SIM};`);
    pass(`import type * as T from ${SIM};`);
    pass(`export type { SimBattle } from ${SIM};`);
  });
  it('checks the imported name, not the local alias', () => {
    pass(`import { rebuild as r } from ${SIM};`);
    flag(`import { snapshot as rebuild } from ${SIM};`);
  });
  it('exempts payoff test/', () => {
    pass(lines(`import { snapshot } from ${SIM};`, `import * as s from ${SIM};`, `export * from ${SIM};`), 'packages/payoff/test/x.ts');
  });
  it('flags a value name that is not on the list', () => {
    for (const name of ['snapshot', 'restore', 'create', 'logOf', 'generateTeam']) flag(`import { ${name} } from ${SIM};`);
    flag(`import { type X, snapshot } from ${SIM};`);
  });
  it('reports the line of the offending name in a multi-line import', () => {
    flag(lines('import {', '  rebuild,', '  snapshot,', '  choose,', `} from ${SIM};`), `${file}:3`);
  });
  it('reports the line of the specifier for a form without a name', () => {
    flag(lines('import', '  * as s', `  from ${SIM};`), `${file}:2`);
    flag(lines('export', '  *', `  from ${SIM};`), `${file}:3`);
  });
  it('flags a namespace, a default and a side-effect import', () => {
    flag(`import * as s from ${SIM};`);
    flag(`import s from ${SIM};`);
    flag(`import s, { rebuild } from ${SIM};`);
    flag(`import ${SIM};`);
  });
  it('flags export * and a value re-export', () => {
    flag(`export * from ${SIM};`);
    flag(`export { create } from ${SIM};`);
    flag(`export { rebuild } from ${SIM};`);
  });
  it('flags a dynamic import and a require with a literal', () => {
    flag(`const m = await import(${SIM});`);
    flag(`const m = require(${SIM});`);
  });
  it('does not see a name in a comment or a string', () => {
    pass(lines(`// import { snapshot } from ${SIM};`, `const s = "import { snapshot } from ${SIM}";`, `import { rebuild } from ${SIM};`));
  });
  it('leaves other packages to PACKAGE-IMPORT', () => {
    const r = check({ 'packages/reasoning-agents/src/x.ts': `import { create } from ${SIM};\n` });
    expect(r.out).toContain('  PACKAGE-IMPORT  packages/reasoning-agents/src/x.ts:1  ');
    expect(r.out).not.toContain('SYMBOL-IMPORT');
  });
  it('does not take a subpath for the package', () => {
    const r = check({ [file]: "import { snapshot } from '@battlelens/sim-adapter/x';\n" });
    expect(r.out).not.toContain('SYMBOL-IMPORT');
  });
});

describe('UNKNOWN-PACKAGE', () => {
  it('flags a package folder with no rule, once', () => {
    const r = check({ 'packages/newthing/src/a.ts': 'export const a = 1;\n', 'packages/newthing/src/b.ts': 'export const b = 2;\n' });
    expect(r.out).toContain('  UNKNOWN-PACKAGE  packages/newthing  no import rule; add one to scripts/check-boundaries.mjs');
    expect(r.out.match(/UNKNOWN-PACKAGE/g)).toHaveLength(1);
    expect(r.status).toBe(1);
  });
});

describe('LEAVES-PACKAGE', () => {
  it('flags a relative import out of the package', () => {
    expectFlag({ 'packages/tracker/src/x.ts': "import { E } from '../../core/src/errors.js';\n" }, 'LEAVES-PACKAGE', 'packages/tracker/src/x.ts:1');
  });
  it('allows relative imports inside the package', () => {
    expectPass({
      'packages/tracker/test/x.test.ts': lines("import { T } from './types.js';", "import { i } from '../src/index.js';"),
    });
  });
});

describe('PRESERVED', () => {
  it.each([
    ['scripts/x.mjs', "import a from '../experiments/round1/a.js';\n"],
    ['bench/suites/x/run.ts', "import a from '../../../experiments/round1/a.js';\n"],
    ['packages/core/src/x.ts', "import a from '../../../experiments/round1/a.js';\n"],
    ['scripts/y.mjs', "import a from '../research/notes.js';\n"],
  ])('flags a relative import into the preserved folders from %s', (file, source) => {
    expectFlag({ [file]: source }, 'PRESERVED', `${file}:1`);
  });
  it('does not flag a similarly named folder', () => {
    expectPass({ 'scripts/x.mjs': "import a from '../experiments-copy/a.js';\n" });
  });
});

describe('NETWORK', () => {
  it('flags node:https and bare http in packages', () => {
    expectFlag({ 'packages/core/src/x.ts': "import https from 'node:https';\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': "import http from 'http';\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': "import { lookup } from 'dns/promises';\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
  });
  it('allows the same import in scripts', () => {
    expectPass({ 'scripts/x.mjs': "import https from 'node:https';\n" });
  });
  it('flags fetch(), new WebSocket, new XMLHttpRequest and new EventSource', () => {
    expectFlag({ 'packages/core/src/x.ts': "const r = await fetch('u');\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': "const s = new WebSocket('u');\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': 'const s = new XMLHttpRequest();\n' }, 'NETWORK', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': "const s = new EventSource('u');\n" }, 'NETWORK', 'packages/core/src/x.ts:1');
  });
  it('allows a call on an object and a function declaration', () => {
    expectPass({ 'packages/core/src/x.ts': lines("client.fetch('u');", 'function fetch() {}') });
  });
});

describe('COMPUTED-IMPORT', () => {
  it('flags import(name) and require(name)', () => {
    expectFlag({ 'packages/core/src/x.ts': 'const m = await import(name);\n' }, 'COMPUTED-IMPORT', 'packages/core/src/x.ts:1');
    expectFlag({ 'packages/core/src/x.ts': 'const m = require(name);\n' }, 'COMPUTED-IMPORT', 'packages/core/src/x.ts:1');
  });
  it('flags a template with a substitution', () => {
    const tick = '`';
    expectFlag({ 'packages/core/src/x.ts': `const m = await import(${tick}./a-\${n}.js${tick});\n` }, 'COMPUTED-IMPORT', 'packages/core/src/x.ts:1');
  });
  it('allows import.meta.url and require.resolve', () => {
    expectPass({ 'packages/core/src/x.ts': lines('const u = import.meta.url;', "const p = require.resolve('x');") });
  });
});

describe('EMPTY-CATCH', () => {
  it.each([
    ['catch {}', 'try { f(); } catch {}'],
    ['catch (e) { }', 'try { f(); } catch (e) { }'],
    ['a block with only a line comment', lines('try {', '  f();', '} catch (e) {', '  // ignore', '}')],
    ['a block with only a block comment', 'try { f(); } catch (e) { /* ignore */ }'],
    ['.catch(() => {})', 'p.catch(() => {});'],
    ['.catch(function () {})', 'p.catch(function () {});'],
    ['.catch(async (e) => {})', 'p.catch(async (e) => {});'],
    ['.catch(e => {})', 'p.catch(e => {});'],
  ])('flags %s', (_name, source) => {
    const r = check({ 'scripts/x.mjs': `${source}\n` });
    expect(r.out).toMatch(/ {2}EMPTY-CATCH {2}scripts\/x\.mjs:\d+ /);
    expect(r.status).toBe(1);
  });
  it('reports the line of the catch keyword', () => {
    expectFlag({ 'scripts/x.mjs': lines('try {', '  f();', '}', 'catch {', '}') }, 'EMPTY-CATCH', 'scripts/x.mjs:4');
  });
  it('allows a catch that rethrows and a .catch that reports', () => {
    expectPass({
      'scripts/x.mjs': lines("try { f(); } catch (e) { throw new Error('x', { cause: e }); }", 'p.catch((e) => { report(e); });'),
    });
  });
});

describe('no false positives from strings, comments and regexes', () => {
  const tick = '`';
  const violation = "import 'pokemon-showdown';";
  it.each([
    ['a single-quoted string', `const s = "${violation}";`],
    ['a double-quoted string', `const s = '${violation}';`],
    ['a template literal', `const s = ${tick}${violation}${tick};`],
    ['a line comment', `// ${violation}`],
    ['a block comment', `/* ${violation} */`],
    ['a regex', "const r = /import 'pokemon-showdown'/;"],
  ])('ignores an import inside %s', (_name, source) => {
    expectPass({ 'packages/core/src/x.ts': `${source}\n` });
  });
  it.each([
    ['a string', "const s = 'try { f(); } catch {}';"],
    ['a template literal', 'const s = `try { f(); } catch {}`;'],
    ['a line comment', '// catch {}'],
    ['a block comment', '/* catch {} and p.catch(() => {}) */'],
  ])('ignores an empty catch inside %s', (_name, source) => {
    expectPass({ 'packages/core/src/x.ts': `${source}\n` });
  });
  it('ignores fetch(), WebSocket and network imports in text', () => {
    expectPass({ 'packages/core/src/x.ts': lines("const a = 'fetch(u)';", "const b = 'new WebSocket(u)';", "// import http from 'http';") });
  });
});

describe('lexer robustness', () => {
  // In each case the violation is on the same line, after the tricky construct, so a lexer that misreads
  // the construct swallows the rest of the line and the violation is not found.
  const V = "import 'pokemon-showdown';";
  it.each([
    ['a division then a quote (an always-regex lexer hides it)', `const q = a / 2, s = '/'; ${V}`],
    ['a division after a closing parenthesis', `const q = (a) / 2, s = '/'; ${V}`],
    ['a division after a postfix increment', `let a = 1, b = 2; const c = a++ / b, s = '/'; ${V}`],
    ['a regex with quotes and // (a never-regex lexer hides it)', String.raw`const r = /['"]\/\/[/]/g; ${V}`],
    ['a regex with a slash and a quote in a class (a class-blind lexer hides it)', `const r = /[/']/; ${V}`],
    ['a regex after return', String.raw`function f(s) { return /["']/.test(s); } ${V}`],
    ['an escaped single quote', String.raw`const a = 'it\'s'; ${V}`],
    ['an escaped double quote', String.raw`const b = "say \"hi\""; ${V}`],
    ['an escaped backtick and an escaped substitution', 'const c = `a\\`b \\${x}`; ' + V],
    ['nested templates and braces in a substitution', 'const s = `a ${ `b ${ { k: 1 }.k } c` } d`; ' + V],
  ])('finds a violation after %s', (_name, source) => {
    expectFlag({ 'packages/core/src/x.ts': source }, 'THIRD-PARTY', 'packages/core/src/x.ts:1');
  });
  it('finds an empty catch inside a template interpolation', () => {
    const source = 'const s = `a ${ () => { try { f(); } catch {} } } b`;';
    expectFlag({ 'scripts/x.mjs': source }, 'EMPTY-CATCH', 'scripts/x.mjs:1');
  });
  it('does not find one in the text around an interpolation', () => {
    expectPass({ 'scripts/x.mjs': 'const s = `try {} catch {} ${1} catch {}`;' });
  });
});

describe('UNREADABLE', () => {
  it.each([
    ['an unterminated template literal', 'const s = `abc\n' + "import 'pokemon-showdown';\n", 1],
    ['an unterminated block comment', "/* never closed\nimport 'pokemon-showdown';\n", 1],
    ['an open substitution', 'const s = `a ${ b\nconst x = 1;\n', 1],
    ['an unclosed parenthesis', 'const a = (1;\n', 1],
    ['an extra closing parenthesis', 'f(1));\n', 1],
    ['an unclosed bracket', 'const b = [1;\n', 1],
    ['an extra closing brace', 'const c = 1;\n}\n', 2],
    ['an unclosed brace', 'function f() {\n  return 1;\n', 1],
  ])('reports %s and exits 1', (_name, source, line) => {
    const r = check({ 'packages/core/src/x.ts': source });
    expect(r.out).toMatch(new RegExp(` {2}UNREADABLE {2}packages/core/src/x\\.ts:${line} `));
    expect(r.status).toBe(1);
  });
});

describe('UNCHECKED', () => {
  it('reports a symbolic link and does not follow it', () => {
    const root = makeTree({ 'scripts/real/a.mjs': 'export const a = 1;\n' });
    symlinkSync(path.join(root, 'scripts', 'real'), path.join(root, 'scripts', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const r = run(root);
    expect(r.out).toContain('  UNCHECKED  scripts/linked  symbolic link is not followed');
    expect(r.status).toBe(1);
  });
});

describe('calls through a global object', () => {
  it.each([
    "globalThis.fetch('u');",
    "window.fetch('u');",
    "self.fetch('u');",
    "globalThis?.fetch('u');",
    "new globalThis.WebSocket('u');",
    "new window.XMLHttpRequest();",
    "new self.EventSource('u');",
    "const r = cond ? fetch(u) : other;",
  ])('flags %s', (source) => {
    expectFlag({ 'packages/core/src/x.ts': `${source}\n` }, 'NETWORK', 'packages/core/src/x.ts:1');
  });
});

// The check does not guess whether "name(" declares a member or calls the global: only "function name(" and
// a private "#name(" are declarations. Three versions of a guess from the surrounding tokens each let a real
// call through somewhere, so a member that is itself named fetch, import or require is reported like a call.
describe('a name followed by "(" is a call unless it cannot be one', () => {
  it.each([
    'function fetch(u) { return u; }',
    'async function fetch(u) { return u; }',
    'function* fetch(u) { yield u; }',
    'export function fetch(u: string): string { return u; }',
    'class C { #fetch(u) {} m() { this.#fetch(1); } }',
    'function require(name) {}',
    'declare function require(id: string): unknown;',
    "client.fetch('u');",
    'api.fetch?.(u);',
    'loader.import(data);',
    'codec.require(id);',
    'const deps: { fetch: (u: string) => Promise<string> } = d;',
    'interface Deps { fetch: (u: string) => Promise<string>; load(u: string): string; }',
    'class P { catch() {} }',
    'const o = { catch(e) {} };',
    'class P { m() {} catch(e) { f(e); } }',
  ])('passes %s', (source) => {
    expectPass({ 'packages/core/src/x.ts': `${source}\n` });
  });

  it.each([
    ['class C { fetch(url: string) { return url; } }', 1],
    ['interface S { fetch(id: string): Promise<string>; }', 1],
    ['class C { async fetch(u) {} }', 1],
    ['class C { static fetch(u) {} }', 1],
    ['class C { *fetch(u) {} }', 1],
    ['class C { get fetch() { return 1; } }', 1],
    ['class C { private fetch(u) {} }', 1],
    ['class C { protected override fetch(u) {} }', 1],
    ['const o = { fetch(u) { return u; } };', 1],
    ['interface S {\n  get(id: string): string\n  fetch(id: string): Promise<string>\n}', 3],
    ['type T = {\n fetch(a: string): void\n}', 2],
    ['class C {\n  x = 1\n  fetch(u: string) { return u }\n}', 3],
    ['class C {\n  @dec()\n  fetch(u: string) { return u }\n}', 3],
    ['export function make(deps: {\n  log(m: string): void;\n  fetch(u: string): Promise<string>;\n}): void {}', 3],
    ['interface Deps {\n  http: {\n    get(url: string): Promise<string>;\n    fetch(url: string): Promise<string>;\n  };\n}', 4],
    ['class Repo<T extends { id: string }> {\n  private items: T[] = [];\n  fetch(id: string): T | undefined { return undefined; }\n}', 3],
    ['class A extends mixin(B) {\n  x = 1;\n  fetch(u: string) { return u; }\n}', 3],
  ])('reports a member named fetch as NETWORK and says to rename it: %s', (source, line) => {
    const r = check({ 'packages/core/src/x.ts': `${source}\n` });
    expect(r.out).toContain(`  NETWORK  packages/core/src/x.ts:${line}  `);
    expect(r.out).toContain('give it another name');
    expect(r.status).toBe(1);
  });

  it.each([
    ['class Loader { import(data) {} }', 1],
    ['interface L { require(id: string): unknown; }', 1],
    ["export function load(codec: { name: string; import(text: string): string }): string { return codec.import('x'); }", 1],
    ['interface L {\n  b: {\n    x: number;\n    require(id: string): unknown;\n  };\n}', 4],
  ])('reports a member named import or require as COMPUTED-IMPORT and says to rename it: %s', (source, line) => {
    const r = check({ 'packages/core/src/x.ts': `${source}\n` });
    expect(r.out).toContain(`  COMPUTED-IMPORT  packages/core/src/x.ts:${line}  `);
    expect(r.out).toContain('give it another name');
    expect(r.status).toBe(1);
  });

  // Each of these passed under one of the earlier guesses.
  it.each([
    ['run(a, {\n  a: c ?\n    fetch(u) :\n    null,\n});', 3],
    ['const o = {\n  opts: {\n    a: c ?\n      fetch(u) :\n      null,\n  },\n};', 4],
    ['const xs = [a, {\n  v: c ?\n    fetch(u) :\n    null,\n}];', 3],
    ['run(a, {\n  load: () =>\n    c ?\n      fetch(u) :\n      null,\n});', 4],
    ['switch (k) {\n  case 1: {\n    const v = c ?\n      fetch(u) :\n      null;\n    break;\n  }\n}', 4],
    ['label: {\n  const v = c ?\n    fetch(u) :\n    null;\n}', 3],
    ['switch (k) {\n  case 1: {\n    fetch(u)\n    {\n    }\n  }\n}', 3],
    ['class C {\n  x = c ?\n    fetch(u) :\n    null\n}', 3],
    ['if (a) { b(); }\nfetch(url)\n{\n c();\n}', 2],
    ['function f() { fetch(url)\n{ c() } }', 1],
    ['const v = map.get\nfetch(u)', 2],
    ['readonly\nfetch(u)', 2],
    ['const f = obj.function\nfetch(u)', 2],
    ['const r = a * fetch(u);', 1],
    ['x = function* () { yield* fetch(u) }', 1],
  ])('flags a call of fetch wherever it stands: %s', (source, line) => {
    expectFlag({ 'packages/core/src/x.ts': `${source}\n` }, 'NETWORK', `packages/core/src/x.ts:${line}`);
  });

  it.each([
    ['run(a, {\n  a: c ?\n    import(p) :\n    null,\n});', 3],
    ['const g = cache.get\nrequire(name)', 2],
    ['class C {\n  static {\n    require(x);\n  }\n}', 3],
  ])('flags a computed import() or require() wherever it stands: %s', (source, line) => {
    expectFlag({ 'packages/core/src/x.ts': `${source}\n` }, 'COMPUTED-IMPORT', `packages/core/src/x.ts:${line}`);
  });
});

describe('smaller rules', () => {
  it('lets a package import its own root', () => {
    expectPass({ 'packages/core/test/x.test.ts': "import a from '..';\n" });
  });
  it('reports a violation once in code without semicolons', () => {
    const r = check({ 'packages/core/src/x.ts': lines('import x = Foo.bar', 'const y = 1', "export { z } from 'pokemon-showdown'") });
    expect(r.out.match(/THIRD-PARTY/g)).toHaveLength(1);
    expect(r.out).toContain('packages/core/src/x.ts:3');
  });
  it('flags a block holding only empty statements', () => {
    expectFlag({ 'scripts/x.mjs': 'try { f(); } catch (e) {;}\n' }, 'EMPTY-CATCH', 'scripts/x.mjs:1');
  });
  it('treats backslash specifiers as relative', () => {
    expectFlag({ 'packages/tracker/src/x.ts': "require('..\\\\..\\\\core\\\\e.js');\n" }, 'LEAVES-PACKAGE', 'packages/tracker/src/x.ts:1');
    expectFlag({ 'scripts/x.mjs': "require('..\\\\experiments\\\\a.js');\n" }, 'PRESERVED', 'scripts/x.mjs:1');
  });
  it('compares the preserved folder names case-insensitively', () => {
    expectFlag({ 'scripts/x.mjs': "import a from '../Experiments/a.js';\n" }, 'PRESERVED', 'scripts/x.mjs:1');
  });
  it('applies PACKAGE-IMPORT outside src/ but not in test/', () => {
    expectFlag({ 'packages/tracker/index.ts': "import a from '@battlelens/sim-adapter';\n" }, 'PACKAGE-IMPORT', 'packages/tracker/index.ts:1');
    expectFlag({ 'packages/tracker/src-extra/x.ts': "import a from '@battlelens/sim-adapter';\n" }, 'PACKAGE-IMPORT', 'packages/tracker/src-extra/x.ts:1');
  });
  it('flags a subpath import (#...) in agents and arena src, which the import table cannot see through', () => {
    expectFlag({ 'packages/agents/src/x.ts': "import { a } from '#o';\n" }, 'PACKAGE-IMPORT', 'packages/agents/src/x.ts:1');
    expectFlag({ 'packages/arena/src/x.ts': "import { a } from '#o';\n" }, 'PACKAGE-IMPORT', 'packages/arena/src/x.ts:1');
  });
  it('flags a dynamic import of a subpath import (#...)', () => {
    expectFlag({ 'packages/agents/src/x.ts': "const m = await import('#o');\n" }, 'PACKAGE-IMPORT', 'packages/agents/src/x.ts:1');
  });
});

describe('review round 2', () => {
  const V = "import 'pokemon-showdown';";
  const flagAt = (source: string, rule: string, line: number, file = 'packages/core/src/x.ts') =>
    expectFlag({ [file]: source }, rule, `${file}:${line}`);

  it.each([
    ['a division after a non-null assertion', `const r = n! / 2; ${V}`, 'THIRD-PARTY'],
    ['a negated regex, not a division', `const t = !/'/.test(s); ${V}`, 'THIRD-PARTY'],
    ['a division after a non-null call result', `const r = f()! / 2, s = '/'; ${V}`, 'THIRD-PARTY'],
    ['a regex after while (...)', `while (x) /'/.test(y); ${V}`, 'THIRD-PARTY'],
    ['a regex after for (...)', `for (const a of b) /'/.test(a); ${V}`, 'THIRD-PARTY'],
    ['an empty catch after a non-null division', 'try { const r = n! / 2; if (r) { g() } } catch {}', 'EMPTY-CATCH'],
    ['an empty catch after if (x) /{/', 'try { if (x) /{/.test(y); } catch {}', 'EMPTY-CATCH'],
  ])('finds the violation after %s', (_name, source, rule) => {
    flagAt(source, rule, 1);
  });

  it('reads a regex after if (...) holding a backtick', () => {
    flagAt("if (x) /`/.test(y);\nimport 'pokemon-showdown';\nconst q = '`';", 'THIRD-PARTY', 2);
  });
  it('reads a regex after if (...) holding a comment opener', () => {
    flagAt("if (x) /[/*]/.test(y);\nimport 'pokemon-showdown';\n/** doc */", 'THIRD-PARTY', 2);
  });
  it('names the kind that does not balance', () => {
    const r = check({ 'scripts/x.mjs': 'f(1));\nconst a = [1;\n' });
    expect(r.out).toContain('parentheses do not balance');
    expect(r.out).toContain('brackets do not balance');
    expect(r.status).toBe(1);
  });

  it.each([
    'fetch?.(u);',
    'globalThis.fetch?.(u);',
    'new globalThis?.WebSocket(u);',
    'window?.fetch?.(u);',
  ])('flags the optional form %s', (source) => {
    flagAt(source, 'NETWORK', 1);
  });

  it.each([
    'fetch(url)\n{ c() }',
    'const a = 1;\nfetch(url)\n{ c() }',
    'function f() {\n  g()\n  fetch(url)\n  { c() }\n}',
    'get\nfetch(u)',
  ])('flags a call followed by a block: %s', (source) => {
    const r = check({ 'packages/core/src/x.ts': `${source}\n` });
    expect(r.out).toMatch(/ {2}NETWORK {2}packages\/core\/src\/x\.ts:\d+ /);
    expect(r.status).toBe(1);
  });

  it('finds an import whose braces hold the word export', () => {
    flagAt("import { export as e } from 'pokemon-showdown';", 'THIRD-PARTY', 1);
  });
});

describe('review round 3', () => {
  const V = "import 'pokemon-showdown';";

  it.each([
    'class C { m() { fetch(u); } }',
    'class C {\n  static {\n    fetch(u);\n  }\n}',
    'class C {\n  f = () => {\n    fetch(u)\n  }\n}',
    'class C {\n  o = { a: 1, b: fetch(u) };\n}',
    'x = { a: 1, b: fetch(u) }',
    'const v = cond ? fetch(u) : other;',
    'if (a) { fetch(u); }',
    'switch (k) { case 1: {\n  fetch(u)\n  }\n}',
    'class C {\n  m() {\n    fetch(u)\n    {\n    }\n  }\n}',
    'function f() { fetch(u)\n{ c() } }',
  ])('still flags a real call: %s', (source) => {
    const r = check({ 'packages/core/src/x.ts': `${source}\n` });
    expect(r.out).toMatch(/ {2}NETWORK {2}packages\/core\/src\/x\.ts:\d+ /);
    expect(r.status).toBe(1);
  });

  it.each([
    ['a double non-null assertion', `const r = x!! / 2; ${V}`],
    ['a double negated regex', `const t = !!/'/.test(s); ${V}`],
    ['a property named in', `const r = stats.in / total, s = '/'; ${V}`],
    ['a method named if', `const r = o.if(a) / 2, s = '/'; ${V}`],
    ['a property named return after ?.', `const r = o?.return / 2, s = '/'; ${V}`],
  ])('finds the violation after %s', (_name, source) => {
    expectFlag({ 'packages/core/src/x.ts': source }, 'THIRD-PARTY', 'packages/core/src/x.ts:1');
  });
});

describe('line numbers', () => {
  it('counts lines through a block comment and a template literal', () => {
    const source = lines('/* first', '   second */', 'const t = `x', 'y`;', "import 'pokemon-showdown';");
    expectFlag({ 'packages/core/src/x.ts': source }, 'THIRD-PARTY', 'packages/core/src/x.ts:5');
  });
});

describe('reporting', () => {
  it('lists every problem sorted by path and line, with the right count', () => {
    const r = check({
      'packages/tracker/src/b.ts': lines("import a from 'pokemon-showdown';", '', 'try { f(); } catch {}'),
      'packages/core/src/a.ts': "import a from '@battlelens/formats';\n",
      'bench/x.ts': "import a from '@smogon/calc';\n",
    });
    const out = r.out.trimEnd().split('\n');
    expect(out[0]).toMatch(/^check-boundaries: FAILED, 4 problem\(s\) in /);
    const heads = out.slice(1).map((l) => l.trim().split(/ {2}/).slice(0, 2).join(' '));
    expect(heads).toEqual([
      'THIRD-PARTY bench/x.ts:1',
      'PACKAGE-IMPORT packages/core/src/a.ts:1',
      'THIRD-PARTY packages/tracker/src/b.ts:1',
      'EMPTY-CATCH packages/tracker/src/b.ts:3',
    ]);
    expect(r.status).toBe(1);
  });
});

describe('exit code 2', () => {
  it('when the root has no packages folder', () => {
    const root = path.join(base, `empty${counter++}`);
    mkdirSync(root, { recursive: true });
    const r = run(root);
    expect(r.status).toBe(2);
    expect(r.err).toContain('packages/');
  });
  it('with two positional arguments', () => {
    const root = makeTree({});
    const r = run(root, root);
    expect(r.status).toBe(2);
    expect(r.err).toContain('at most one');
  });
  it('with an unknown option', () => {
    const r = run('--nope');
    expect(r.status).toBe(2);
    expect(r.err).toContain('--nope');
  });
});
