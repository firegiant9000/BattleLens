// Statically checks the package boundaries and a few hygiene rules over the source tree.
//
//   node scripts/check-boundaries.mjs [rootDir]     (default: the repository root, the parent of scripts/)
//
// Exit codes: 0 no problems; 1 problems found (one line each: "  <RULE>  <path>:<line>  <detail>");
// 2 the check could not run (more than one argument, an unknown option, no packages/ folder under the root).
//
// Scanned: .ts .mts .cts .js .mjs .cjs files under <root>/packages, <root>/bench and <root>/scripts,
// skipping node_modules. Rules:
//   THIRD-PARTY      pokemon-showdown only in packages/sim-adapter, @smogon/calc only in packages/calc-adapter,
//                    @pkmn/* only in packages/tracker (tests included, type-only imports included)
//   PACKAGE-IMPORT   which @battlelens/* packages a package's src/ may import (table below); a subpath
//                    import ('#...', which the import table cannot see through) is never allowed outside test/
//   SYMBOL-IMPORT    which value names a package's src/ may take from one package (ALLOWED_SYMBOLS; today
//                    payoff from '@battlelens/sim-adapter'). The imported name is checked, not the local alias;
//                    type-only forms are free; a namespace, default or side-effect import, export * and a
//                    literal import() or require() are refused. It guards against a later widening of what
//                    payoff reaches: a lexer check on the source, not runtime enforcement
//   UNKNOWN-PACKAGE  a package folder with source but no row in the table
//   LEAVES-PACKAGE   a relative import in packages/<name>/ that resolves outside it
//   PRESERVED        a relative import into research/ or experiments/
//   NETWORK          network modules, fetch(), WebSocket, XMLHttpRequest, EventSource in packages/
//   CREATE-REQUIRE   in packages/ outside test/: any import, re-export, require() or import() of 'module' or
//                    'node:module', and any mention of createRequire or getBuiltinModule (a name or a string
//                    key). \u escapes in names and strings are decoded first. It removes the capability to
//                    build a require function the import rules above cannot see
//   COMPUTED-IMPORT  import() or require() whose argument is not one string literal
//   EMPTY-CATCH      a catch block or a .catch(handler) with nothing but comments or ";" in it
//   UNREADABLE       a file the lexer cannot read to the end: it ends inside a template, a "${" or a block
//                    comment, or its braces, parentheses or brackets do not balance (a misread is a finding,
//                    never a pass; exit 1)
//   UNCHECKED        a symbolic link under a scanned folder; it is not followed
// Exit 2 is for a file that cannot be read or an internal failure (the message names the path).
//
// The checks run over tokens from a small lexer, never over raw text, so imports or empty catches that
// appear inside strings, template text, comments or regular expressions are not seen. Known limits: a regex
// after ")" is recognised only after the condition of if/while/for/with, and a regex right after "}" is read
// as a division (a misread like this usually shows up as UNREADABLE); JSX is not understood; \u and \x escapes
// are decoded in names, strings and templates without substitutions, other escapes and template text with
// substitutions are not; a token checker cannot see a concatenated or computed getBuiltinModule key
// (process['getBuiltin'+'Module']), process.binding or process.mainModule?.require, which are accepted under
// the no-untrusted-agents ruling; .catch(() => undefined), .catch(noop) and .then(ok, () => {}) are not
// treated as empty handlers; globalThis['fetch'](u), aliases of fetch and a call written with type arguments
// (fetch<T>(u), which does not type-check for the global) are not seen.
//
// A name followed by "(" is taken for a call unless it follows "function" or is a private "#name". So a
// method or signature that is itself named fetch, import or require is reported like a call (NETWORK or
// COMPUTED-IMPORT): tokens cannot tell the two apart, and a wrong guess would let a real call through. Give
// such a member another name. A property holding a function ("fetch: (u: string) => ...") and a call on an
// object ("client.fetch(u)") are not affected.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN_DIRS = ['packages', 'bench', 'scripts'];
const EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs']);

// Which @battlelens/* packages the src/ of each package may import. Add a row for every new package.
const ALLOWED_PACKAGE_IMPORTS = {
  core: [],
  formats: ['core'],
  'sim-adapter': ['core'],
  'calc-adapter': ['core'],
  tracker: ['core'],
  'player-view': ['core', 'tracker'],
  beliefs: ['core', 'player-view'],
  agents: ['core'],
  arena: ['core', 'formats', 'sim-adapter'],
  'oracle-agents': ['core', 'sim-adapter', 'calc-adapter', 'arena', 'player-view', 'payoff'],
  testkit: ['core', 'sim-adapter', 'calc-adapter', 'tracker'],
  payoff: ['core', 'player-view', 'sim-adapter'],
  'reasoning-agents': ['core', 'calc-adapter', 'player-view', 'beliefs', 'payoff'],
};

// Package -> target package (the exact specifier '@battlelens/<target>') -> the value names its src/ may take
// from it. Type-only imports are free. Add a row to narrow another package.
const ALLOWED_SYMBOLS = {
  payoff: {
    'sim-adapter': ['rebuild', 'choose', 'legalActions', 'statusOf', 'truthOf', 'requestOf', 'moveInfo', 'speciesInfo'],
  },
};

// Third-party module -> the one folder that may import it.
const THIRD_PARTY = [
  { match: (s) => s === 'pokemon-showdown' || s.startsWith('pokemon-showdown/'), name: 'pokemon-showdown', home: 'packages/sim-adapter/' },
  { match: (s) => s === '@smogon/calc' || s.startsWith('@smogon/calc/'), name: '@smogon/calc', home: 'packages/calc-adapter/' },
  { match: (s) => s.startsWith('@pkmn/'), name: '@pkmn/*', home: 'packages/tracker/' },
];

const NETWORK_MODULES = new Set(['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns']);
const NETWORK_GLOBALS = new Set(['WebSocket', 'XMLHttpRequest', 'EventSource']);

// A "/" after one of these words starts a regular expression, not a division.
const REGEX_AFTER = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await',
]);

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------------------
// Lexer. Tokens: { t: 'id' | 'p' | 'str' | 'num' | 're' | 'tpl' | 'tplend', v, line }.
// A template without substitutions is a 'str'. One with substitutions is 'tpl', then the tokens of each
// substitution (opened by a 'p' token "${"), then 'tplend'. Comments and the text of strings, templates and
// regular expressions never become code tokens.

const isIdStart = (c) => /[A-Za-z_$]/.test(c) || c.charCodeAt(0) > 127;
const isIdPart = (c) => /[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 127;
const isDigit = (c) => c >= '0' && c <= '9';

/** Decodes "\uXXXX" or "\u{X...}" at index i: { text, end } or null when it is not a valid escape. */
function readUnicodeEscape(src, i) {
  const m = /^\\u(?:([0-9a-fA-F]{4})|\{([0-9a-fA-F]{1,6})\})/.exec(src.slice(i, i + 12));
  if (m === null) return null;
  const code = parseInt(m[1] ?? m[2], 16);
  if (code > 0x10ffff) return null;
  return { text: String.fromCodePoint(code), end: i + m[0].length };
}

/** Decodes \u, \u{} and \x escapes in raw template text; any other backslash pair (such as "\\") is kept as written. */
function decodeEscapes(text) {
  let out = '';
  for (let k = 0; k < text.length; ) {
    if (text[k] !== '\\') {
      out += text[k++];
      continue;
    }
    if (text[k + 1] === 'u') {
      const esc = readUnicodeEscape(text, k);
      if (esc !== null) {
        out += esc.text;
        k = esc.end;
        continue;
      }
    } else if (text[k + 1] === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(k + 2, k + 4))) {
      out += String.fromCharCode(parseInt(text.slice(k + 2, k + 4), 16));
      k += 4;
      continue;
    }
    out += text.slice(k, k + 2);
    k += 2;
  }
  return out;
}

/** Returns { tokens, open } where open lists what was still open at the end of the file: { what, line }. */
function tokenize(src) {
  const tokens = [];
  const open = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let depth = 0;
  const templateDepths = []; // brace depth at which each open "${" started
  const templateLines = []; // line of each open "${"

  const add = (t, v, at) => {
    const tok = { t, v, line: at };
    tokens.push(tok);
    return tok;
  };

  // The token before each open "(" is remembered so that the ")" of if/while/for/with can be marked: a "/"
  // after it starts a regular expression. Brackets are counted to report a file the lexer misread.
  const parenStack = [];
  const opener = { '{': [], '(': [], '[': [] };
  const closerOf = { '}': '{', ')': '(', ']': '[' };
  const kindName = { '{': 'braces', '(': 'parentheses', '[': 'brackets' };
  const unbalanced = new Set();

  // True when the token ends an operand, so that a following "/" is a division.
  const endsOperand = (idx) => {
    const t = tokens[idx];
    if (t === undefined) return false;
    // A keyword right after "." is a property name ("stats.in / total"), so it ends an operand.
    if (t.t === 'id') return !REGEX_AFTER.has(t.v) || isP(tokens[idx - 1], '.');
    if (t.t === 'p') return (t.v === ')' && t.ctl !== true) || t.v === ']' || t.v === '++' || t.v === '--';
    return true;
  };

  const regexAllowed = () => {
    const last = tokens[tokens.length - 1];
    if (!last) return true;
    if (last.t === 'p') {
      if (last.v === ')') return last.ctl === true;
      // TypeScript non-null assertion: "n! / 2" is a division, "!/re/.test(s)" is a negated regex.
      if (last.v === '!') {
        let idx = tokens.length - 1;
        while (isP(tokens[idx], '!')) idx--;
        return !endsOperand(idx);
      }
      return ![']', '}', '++', '--'].includes(last.v);
    }
    if (last.t === 'id') return REGEX_AFTER.has(last.v) && !isP(tokens[tokens.length - 2], '.');
    return false;
  };

  // Reads template text from i up to the closing backtick or the next "${". Returns { text, closed }.
  const readTemplateText = () => {
    let text = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        text += src.slice(i, i + 2);
        if (src[i + 1] === '\n') line++;
        i += 2;
      } else if (c === '`') {
        i++;
        return { text, closed: true };
      } else if (c === '$' && src[i + 1] === '{') {
        i += 2;
        return { text, closed: false };
      } else {
        if (c === '\n') line++;
        text += c;
        i++;
      }
    }
    return { text, closed: true, eof: true };
  };

  if (src.startsWith('#!')) {
    while (i < n && src[i] !== '\n') i++;
  }

  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      line++;
      i++;
    } else if (c <= ' ' || c === ' ' || c === '﻿' || c === ' ' || c === ' ') {
      i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) open.push({ what: 'block comment left open', line });
      const stop = end === -1 ? n : end + 2;
      for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
      i = stop;
    } else if (c === '"' || c === "'") {
      const start = line;
      let value = '';
      i++;
      while (i < n) {
        const d = src[i];
        if (d === '\\') {
          if (src[i + 1] === '\r' && src[i + 2] === '\n') {
            line++;
            i += 3;
          } else if (src[i + 1] === 'u' && readUnicodeEscape(src, i) !== null) {
            const esc = readUnicodeEscape(src, i);
            value += esc.text;
            i = esc.end;
          } else if (src[i + 1] === 'x' && /^[0-9a-fA-F]{2}$/.test(src.slice(i + 2, i + 4))) {
            value += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
            i += 4;
          } else {
            if (src[i + 1] === '\n') line++;
            value += src[i + 1] ?? '';
            i += 2;
          }
        } else if (d === c) {
          i++;
          break;
        } else if (d === '\n') {
          break; // unterminated: stop here so one bad quote cannot swallow the rest of the file
        } else {
          value += d;
          i++;
        }
      }
      add('str', value, start);
    } else if (c === '`') {
      const start = line;
      i++;
      const seg = readTemplateText();
      if (seg.eof) open.push({ what: 'template literal left open', line: start });
      if (seg.closed) {
        add('str', decodeEscapes(seg.text), start);
      } else {
        add('tpl', null, start);
        add('p', '${', line);
        templateDepths.push(depth);
        templateLines.push(line);
        depth++;
      }
    } else if (c === '}' && templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === depth - 1) {
      depth--;
      templateDepths.pop();
      templateLines.pop();
      const seg = readTemplateText();
      if (seg.eof) open.push({ what: 'template literal left open', line });
      if (seg.closed) {
        add('tplend', null, line);
      } else {
        add('p', '${', line);
        templateDepths.push(depth);
        templateLines.push(line);
        depth++;
      }
    } else if (c === '/' && regexAllowed()) {
      const start = line;
      let inClass = false;
      i++;
      while (i < n) {
        const d = src[i];
        if (d === '\\') {
          i += 2;
        } else if (d === '\n') {
          break; // unterminated: do not swallow the following lines
        } else if (d === '[') {
          inClass = true;
          i++;
        } else if (d === ']') {
          inClass = false;
          i++;
        } else if (d === '/' && !inClass) {
          i++;
          break;
        } else {
          i++;
        }
      }
      while (i < n && isIdPart(src[i])) i++;
      add('re', null, start);
    } else if (isIdStart(c) || (c === '\\' && src[i + 1] === 'u')) {
      let name = '';
      while (i < n) {
        if (src[i] === '\\' && src[i + 1] === 'u') {
          const esc = readUnicodeEscape(src, i);
          if (esc === null) break;
          name += esc.text;
          i = esc.end;
        } else if (isIdPart(src[i])) {
          name += src[i];
          i++;
        } else break;
      }
      if (name === '') {
        add('p', c, line);
        i++;
      } else add('id', name, line);
    } else if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      const s = i;
      i++;
      while (i < n) {
        const d = src[i];
        const prev = src[i - 1];
        const hex = /^0[xX]/.test(src.slice(s, s + 2));
        if (isIdPart(d) || d === '.') i++;
        else if ((d === '+' || d === '-') && (prev === 'e' || prev === 'E') && !hex) i++;
        else break;
      }
      add('num', src.slice(s, i), line);
    } else if (c === '=' && src[i + 1] === '>') {
      add('p', '=>', line);
      i += 2;
    } else if (c === '.' && src[i + 1] === '.' && src[i + 2] === '.') {
      add('p', '...', line);
      i += 3;
    } else if ((c === '+' || c === '-') && src[i + 1] === c) {
      add('p', c + c, line);
      i += 2;
    } else {
      let ctl = false;
      if (c === '{') depth++;
      else if (c === '}') depth--;
      if (c === '(') {
        const before = tokens[tokens.length - 1];
        const afterAwait = before !== undefined && isId(before, 'await') && isId(tokens[tokens.length - 2], 'for');
        parenStack.push(afterAwait || (before !== undefined && before.t === 'id' && ['if', 'while', 'for', 'with'].includes(before.v) && !isP(tokens[tokens.length - 2], '.')));
      } else if (c === ')') {
        ctl = parenStack.pop() === true;
      }
      if (c === '{' || c === '(' || c === '[') {
        opener[c].push(line);
      } else if (c === '}' || c === ')' || c === ']') {
        const open2 = closerOf[c];
        if (opener[open2].length > 0) opener[open2].pop();
        else if (!unbalanced.has(open2)) {
          unbalanced.add(open2);
          open.push({ what: `${kindName[open2]} do not balance (unexpected "${c}")`, line });
        }
      }
      const tok = add('p', c, line);
      if (ctl) tok.ctl = true;
      i++;
    }
  }
  for (const [o, lines] of Object.entries(opener)) {
    if (lines.length > 0 && !unbalanced.has(o)) {
      open.push({ what: `${kindName[o]} do not balance (${lines.length} unclosed "${o}")`, line: lines[lines.length - 1] });
    }
  }
  for (let k = 0; k < templateDepths.length; k++) open.push({ what: '"${" substitution left open', line: templateLines[k] });
  return { tokens, open };
}

// ---------------------------------------------------------------------------------------------------------
// Token helpers.

const isP = (tok, v) => tok !== undefined && tok.t === 'p' && tok.v === v;
const isId = (tok, v) => tok !== undefined && tok.t === 'id' && tok.v === v;

/** Index of the ")" that matches the "(" at index open, or -1. */
function matchParen(tokens, open) {
  let level = 0;
  for (let k = open; k < tokens.length; k++) {
    if (isP(tokens[k], '(')) level++;
    else if (isP(tokens[k], ')')) {
      level--;
      if (level === 0) return k;
    }
  }
  return -1;
}

/** Index of the "}" that matches the "{" at index open, or -1. */
function matchBrace(tokens, open) {
  let level = 0;
  for (let k = open; k < tokens.length; k++) {
    if (isP(tokens[k], '{')) level++;
    else if (isP(tokens[k], '}')) {
      level--;
      if (level === 0) return k;
    }
  }
  return -1;
}

/** From index k, find `from '<spec>'` before a ";" ; returns { spec, line } or undefined. */
function findFromClause(tokens, k) {
  let braces = 0;
  for (; k < tokens.length; k++) {
    if (isP(tokens[k], '{')) braces++;
    else if (isP(tokens[k], '}')) braces--;
    // Without semicolons the next statement may start before any "from"; do not run into it. An import or
    // export keyword inside braces is a name (`import { export as e }`), not a new statement.
    if (isP(tokens[k], ';') || (braces <= 0 && (isId(tokens[k], 'import') || isId(tokens[k], 'export')))) return undefined;
    if (isId(tokens[k], 'from') && tokens[k + 1] !== undefined && tokens[k + 1].t === 'str') {
      return { spec: tokens[k + 1].v, line: tokens[k + 1].line, fromIdx: k };
    }
  }
  return undefined;
}

/** Every module reference in a token stream: { spec, line, computed } (computed means not one string literal). */
function findImports(tokens) {
  const found = [];
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t !== 'id') continue;
    const prev = tokens[k - 1];
    const next = tokens[k + 1];

    if (tok.v === 'import') {
      if (isP(prev, '.')) continue;
      if (isP(next, '(')) {
        if (!isNamedDeclaration(tokens, k)) found.push({ ...callArgument(tokens, k + 1, tok.line), form: 'call' });
      } else if (isP(next, '.')) {
        continue; // import.meta is not an import
      } else if (next !== undefined && next.t === 'str') {
        found.push({ spec: next.v, line: next.line, computed: false, form: 'side' });
      } else {
        const clause = findFromClause(tokens, k + 1);
        if (clause) found.push({ ...clause, computed: false, form: 'import', start: k + 1 });
      }
    } else if (tok.v === 'export') {
      let j = k + 1;
      const typeOnly = isId(tokens[j], 'type');
      if (typeOnly) j++;
      if (isP(tokens[j], '*')) {
        const clause = findFromClause(tokens, j + 1);
        if (clause) found.push({ ...clause, computed: false, form: 'exportStar', typeOnly });
      } else if (isP(tokens[j], '{')) {
        const close = matchBrace(tokens, j);
        if (close !== -1 && isId(tokens[close + 1], 'from') && tokens[close + 2] !== undefined && tokens[close + 2].t === 'str') {
          found.push({ spec: tokens[close + 2].v, line: tokens[close + 2].line, computed: false, form: 'exportNamed', typeOnly, start: j, close });
        }
      }
    } else if (tok.v === 'require') {
      if (isP(prev, '.')) continue;
      if (isP(next, '(') && !isNamedDeclaration(tokens, k)) found.push({ ...callArgument(tokens, k + 1, tok.line), form: 'call' });
    }
  }
  return found;
}

/** The comma-separated items between the "{" at open and its "}" at close, each as an array of tokens. */
function braceItems(tokens, open, close) {
  const items = [];
  let cur = [];
  for (let k = open + 1; k < close; k++) {
    if (isP(tokens[k], ',')) {
      if (cur.length) items.push(cur);
      cur = [];
    } else cur.push(tokens[k]);
  }
  if (cur.length) items.push(cur);
  return items;
}

/**
 * The value names (or whole forms) a reference to the module takes, for SYMBOL-IMPORT: [{ name, line }] where
 * name is the imported name (left of "as") or a description of the form. Type-only forms give nothing.
 * The line is that of the offending name where there is one; for a form without a name (namespace, default,
 * side-effect, export *, a call) it is the line of the import's specifier.
 */
function valueUses(tokens, imp) {
  const uses = [];
  const named = (open, close, reexport) => {
    for (const item of braceItems(tokens, open, close)) {
      if (isId(item[0], 'type') && item.length >= 2 && !isId(item[1], 'as')) continue; // inline type
      // A value re-export widens what payoff offers its callers, so it is refused even for an allowed name.
      uses.push({ name: reexport ? `a re-export of ${item[0].v}` : item[0].v, line: item[0].line });
    }
  };
  switch (imp.form) {
    case 'side':
      uses.push({ name: 'a side-effect import', line: imp.line });
      break;
    case 'call':
      uses.push({ name: 'a dynamic import() or require()', line: imp.line });
      break;
    case 'exportStar':
      if (!imp.typeOnly) uses.push({ name: 'export * from', line: imp.line });
      break;
    case 'exportNamed':
      if (!imp.typeOnly) named(imp.start, imp.close, true);
      break;
    case 'import': {
      let i = imp.start;
      if (isId(tokens[i], 'type') && i + 1 < imp.fromIdx && !isP(tokens[i + 1], ',')) break; // import type ...
      if (tokens[i].t === 'id') {
        uses.push({ name: 'a default import', line: tokens[i].line });
        i++;
        if (isP(tokens[i], ',')) i++;
      }
      if (isP(tokens[i], '*')) uses.push({ name: 'a namespace import', line: tokens[i].line });
      else if (isP(tokens[i], '{')) {
        const close = matchBrace(tokens, i);
        if (close !== -1) named(i, close);
      }
      break;
    }
  }
  return uses;
}

/**
 * True when the name at k (followed by "(") is unmistakably not a call of the global of that name: it follows
 * the keyword "function" ("function name(", "function* name(") or it is a private name ("#name(").
 *
 * Nothing else is guessed. A method or a signature named fetch, import or require in a class, an interface or
 * an object literal reads, token by token, like a call. Telling the two apart needs a parser; three attempts
 * to do it from the surrounding tokens each let a real call through somewhere. So such a member is reported
 * like a call, and the remedy is another name for it.
 */
function isNamedDeclaration(tokens, k) {
  const prev = tokens[k - 1];
  if (isP(prev, '#')) return true;
  // "obj.function" is a property, not the keyword.
  if (isId(prev, 'function')) return !isP(tokens[k - 2], '.');
  return isP(prev, '*') && isId(tokens[k - 2], 'function') && !isP(tokens[k - 3], '.');
}

/** Index of the "{" that matches the "}" at index close, or -1. */
function matchBraceBack(tokens, close) {
  let level = 0;
  for (let k = close; k >= 0; k--) {
    if (isP(tokens[k], '}')) level++;
    else if (isP(tokens[k], '{')) {
      level--;
      if (level === 0) return k;
    }
  }
  return -1;
}

/** The argument of the call whose "(" is at index open: a computed result unless it is one string literal. */
function callArgument(tokens, open, line) {
  const arg = tokens[open + 1];
  const after = tokens[open + 2];
  if (arg !== undefined && arg.t === 'str' && (isP(after, ')') || isP(after, ','))) {
    return { spec: arg.v, line: arg.line, computed: false };
  }
  return { spec: null, line, computed: true };
}

/** True when tokens[open] is "{" and the block holds nothing, or only empty statements (";"). */
function isEmptyBlock(tokens, open) {
  if (!isP(tokens[open], '{')) return false;
  let j = open + 1;
  while (isP(tokens[j], ';')) j++;
  return isP(tokens[j], '}');
}

/** Lines of every catch clause and .catch(handler) whose block is empty. */
function findEmptyCatches(tokens) {
  const lines = [];
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (!isId(tok, 'catch')) continue;
    if (isP(tokens[k - 1], '.')) {
      if (!isP(tokens[k + 1], '(')) continue;
      let j = k + 2;
      if (isId(tokens[j], 'async')) j++;
      if (isId(tokens[j], 'function')) {
        j++;
        if (tokens[j] !== undefined && tokens[j].t === 'id') j++;
        if (!isP(tokens[j], '(')) continue;
        const close = matchParen(tokens, j);
        if (close !== -1 && isEmptyBlock(tokens, close + 1)) lines.push(tok.line);
        continue;
      }
      if (isP(tokens[j], '(')) {
        const close = matchParen(tokens, j);
        if (close === -1) continue;
        j = close + 1;
        if (isP(tokens[j], ':')) {
          // A return type annotation: skip to the arrow, but not far.
          const limit = j + 20;
          while (j < limit && j < tokens.length && !isP(tokens[j], '=>')) j++;
        }
      } else if (tokens[j] !== undefined && tokens[j].t === 'id') {
        j++;
      } else {
        continue;
      }
      if (isP(tokens[j], '=>') && isEmptyBlock(tokens, j + 1)) lines.push(tok.line);
    } else {
      // A catch clause follows the "}" of a try block; anything else named catch is a method or a key.
      if (!isP(tokens[k - 1], '}')) continue;
      const openBrace = matchBraceBack(tokens, k - 1);
      if (openBrace === -1 || !isId(tokens[openBrace - 1], 'try')) continue;
      let j = k + 1;
      if (isP(tokens[j], '(')) {
        const close = matchParen(tokens, j);
        if (close === -1) continue;
        j = close + 1;
      }
      if (isEmptyBlock(tokens, j)) lines.push(tok.line);
    }
  }
  return lines;
}

const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/** True when the "." at index dot is a member access on globalThis, window or self (also "?."). */
function globalObjectBefore(tokens, dot) {
  let j = dot - 1;
  if (isP(tokens[j], '?')) j--;
  return tokens[j] !== undefined && tokens[j].t === 'id' && GLOBAL_OBJECTS.has(tokens[j].v);
}

/** Lines of every use of the network: global fetch(), WebSocket, XMLHttpRequest and EventSource. */
function findNetworkUses(tokens) {
  const uses = [];
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t !== 'id') continue;
    const optionalCall = isP(tokens[k + 1], '?') && isP(tokens[k + 2], '.') && isP(tokens[k + 3], '(');
    if (tok.v === 'fetch' && (isP(tokens[k + 1], '(') || optionalCall)) {
      const viaGlobal = isP(tokens[k - 1], '.') && globalObjectBefore(tokens, k - 1);
      const plain = !isP(tokens[k - 1], '.') && !isNamedDeclaration(tokens, k);
      if (viaGlobal) uses.push({ line: tok.line, detail: 'calls fetch()' });
      else if (plain) uses.push({ line: tok.line, detail: 'calls fetch() (a member named fetch reads the same here: give it another name)' });
    } else if (tok.v === 'new') {
      let j = k + 1;
      if (tokens[j] !== undefined && tokens[j].t === 'id' && GLOBAL_OBJECTS.has(tokens[j].v)) {
        if (isP(tokens[j + 1], '.')) j += 2;
        else if (isP(tokens[j + 1], '?') && isP(tokens[j + 2], '.')) j += 3;
      }
      if (tokens[j] !== undefined && tokens[j].t === 'id' && NETWORK_GLOBALS.has(tokens[j].v)) {
        uses.push({ line: tok.line, detail: `uses new ${tokens[j].v}` });
      }
    }
  }
  return uses;
}

/** Every mention of createRequire or getBuiltinModule, as a name or as a string key (ns['createRequire']). */
function findCreateRequire(tokens) {
  const lines = [];
  for (const tok of tokens) {
    if ((tok.t === 'id' || tok.t === 'str') && (tok.v === 'createRequire' || tok.v === 'getBuiltinModule')) lines.push({ line: tok.line, name: tok.v });
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------------------
// File walking and the rules.

/** Collects source files into out and symbolic links (never followed) into links. */
function listSourceFiles(dir, out, links) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      links.push(full);
    } else if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') listSourceFiles(full, out, links);
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
}

function isRelative(spec) {
  return spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../');
}

function checkFile(rel, source, problems) {
  const { tokens, open } = tokenize(source);
  const parts = rel.split('/');
  const inPackages = parts[0] === 'packages';
  const pkg = inPackages && parts.length >= 3 ? parts[1] : null;
  const isTest = pkg !== null && parts[2] === 'test' && parts.length >= 4;
  const add = (rule, line, detail) => problems.push({ rule, path: rel, line, detail });

  for (const o of open) add('UNREADABLE', o.line, `${o.what}; the rest of the file cannot be checked`);

  for (const imp of findImports(tokens)) {
    if (imp.computed) {
      add('COMPUTED-IMPORT', imp.line, 'import() or require() with a computed argument cannot be checked (a member named import or require reads the same here: give it another name)');
      continue;
    }
    const spec = imp.spec;

    for (const rule of THIRD_PARTY) {
      if (rule.match(spec) && !rel.startsWith(rule.home)) {
        add('THIRD-PARTY', imp.line, `imports '${spec}'; ${rule.name} is allowed only in ${rule.home}`);
      }
    }

    if (pkg !== null && !isTest && Object.hasOwn(ALLOWED_PACKAGE_IMPORTS, pkg) && spec.startsWith('@battlelens/')) {
      const target = spec.slice('@battlelens/'.length).split('/')[0];
      if (!ALLOWED_PACKAGE_IMPORTS[pkg].includes(target)) {
        const allowed = ALLOWED_PACKAGE_IMPORTS[pkg];
        add('PACKAGE-IMPORT', imp.line, `packages/${pkg}/ (outside test/) may not import '${spec}' (allowed: ${allowed.length ? allowed.join(', ') : 'none'})`);
      }
    }
    if (pkg !== null && parts[2] === 'src' && spec.startsWith('@battlelens/') && Object.hasOwn(ALLOWED_SYMBOLS, pkg) && Object.hasOwn(ALLOWED_SYMBOLS[pkg], spec.slice('@battlelens/'.length))) {
      const allowedNames = ALLOWED_SYMBOLS[pkg][spec.slice('@battlelens/'.length)];
      for (const use of valueUses(tokens, imp)) {
        if (!allowedNames.includes(use.name)) {
          add('SYMBOL-IMPORT', use.line, `packages/${pkg}/src/ takes ${/^[A-Za-z_$][\w$]*$/.test(use.name) ? `'${use.name}'` : use.name} from '${spec}'; only these values are allowed: ${allowedNames.join(', ')} (types may be imported freely)`);
        }
      }
    }
    if (pkg !== null && !isTest && spec.startsWith('#')) {
      add('PACKAGE-IMPORT', imp.line, `packages/${pkg}/ (outside test/) may not import '${spec}': subpath imports ('#...') are not allowed in package sources because the import table cannot see through them`);
    }

    // Backslashes are path separators on Windows, so a specifier written with them is still relative.
    const relSpec = spec.replaceAll('\\', '/');
    if (isRelative(relSpec)) {
      const resolved = path.posix.normalize(path.posix.join(parts.slice(0, -1).join('/'), relSpec)).toLowerCase();
      if (pkg !== null && resolved !== `packages/${pkg.toLowerCase()}` && !resolved.startsWith(`packages/${pkg.toLowerCase()}/`)) {
        add('LEAVES-PACKAGE', imp.line, `relative import '${spec}' resolves outside packages/${pkg}/`);
      }
      for (const dir of ['research', 'experiments']) {
        if (resolved === dir || resolved.startsWith(`${dir}/`)) {
          add('PRESERVED', imp.line, `relative import '${spec}' reaches into ${dir}/`);
        }
      }
    }

    if (inPackages && !isTest && (spec === 'module' || spec === 'node:module')) {
      add('CREATE-REQUIRE', imp.line, `imports '${spec}'; node:module is not allowed in packages/ (outside test/): it hands out a require function the import check cannot see`);
    }

    if (inPackages) {
      const bare = (spec.startsWith('node:') ? spec.slice(5) : spec).split('/')[0];
      if (NETWORK_MODULES.has(bare)) add('NETWORK', imp.line, `imports '${spec}'; packages/ must not use the network`);
    }
  }

  if (inPackages) {
    for (const use of findNetworkUses(tokens)) add('NETWORK', use.line, `${use.detail}; packages/ must not use the network`);
  }
  if (inPackages && !isTest) {
    for (const { line, name } of findCreateRequire(tokens)) {
      add('CREATE-REQUIRE', line, `${name} is not allowed in packages/ (outside test/): it loads modules the import check cannot see`);
    }
  }
  for (const line of findEmptyCatches(tokens)) {
    add('EMPTY-CATCH', line, 'catch block has no code; handle the error or let it propagate');
  }
}

function main(argv) {
  const positional = [];
  for (const arg of argv) {
    if (arg.startsWith('-')) {
      console.error(`check-boundaries: unknown option ${arg}`);
      return 2;
    }
    positional.push(arg);
  }
  if (positional.length > 1) {
    console.error('check-boundaries: expected at most one argument (the root directory)');
    return 2;
  }
  const root = path.resolve(positional[0] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const packagesDir = path.join(root, 'packages');
  if (!existsSync(packagesDir) || !statSync(packagesDir).isDirectory()) {
    console.error(`check-boundaries: no packages/ folder under ${root}`);
    return 2;
  }

  const files = [];
  const links = [];
  try {
    for (const dir of SCAN_DIRS) {
      const full = path.join(root, dir);
      if (existsSync(full) && statSync(full).isDirectory()) listSourceFiles(full, files, links);
    }
  } catch (error) {
    console.error(`check-boundaries: could not list files under ${root}: ${error.message}`);
    return 2;
  }

  const problems = [];
  const unknown = new Set();
  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const parts = rel.split('/');
    if (parts[0] === 'packages' && parts.length >= 3 && !Object.hasOwn(ALLOWED_PACKAGE_IMPORTS, parts[1])) {
      unknown.add(parts[1]);
    }
    try {
      checkFile(rel, readFileSync(file, 'utf8'), problems);
    } catch (error) {
      console.error(`check-boundaries: could not check ${rel}: ${error.message}`);
      return 2;
    }
  }
  for (const name of unknown) {
    problems.push({ rule: 'UNKNOWN-PACKAGE', path: `packages/${name}`, line: 0, detail: 'no import rule; add one to scripts/check-boundaries.mjs' });
  }
  for (const link of links) {
    problems.push({ rule: 'UNCHECKED', path: path.relative(root, link).split(path.sep).join('/'), line: 0, detail: 'symbolic link is not followed' });
  }

  const lines = new Map();
  for (const p of problems) {
    const where = p.line > 0 ? `${p.path}:${p.line}` : p.path;
    lines.set(`  ${p.rule}  ${where}  ${p.detail}`, p);
  }
  if (lines.size === 0) {
    console.log(`check-boundaries: OK, ${files.length} files checked`);
    return 0;
  }
  const sorted = [...lines.entries()].sort(
    ([, a], [, b]) => byCodeUnit(a.path, b.path) || a.line - b.line || byCodeUnit(a.rule, b.rule) || byCodeUnit(a.detail, b.detail),
  );
  console.log(`check-boundaries: FAILED, ${sorted.length} problem(s) in ${root}`);
  for (const [text] of sorted) console.log(text);
  return 1;
}

// Always runs: a checker must never exit 0 without having checked, even when started through a link.
process.exitCode = main(process.argv.slice(2));

