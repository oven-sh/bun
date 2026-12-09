// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, latin1, u64 } from "dough";
import { Ref, USIZE_MAX, unreachable } from "../rust/core.ts";
import { NOTHING, isSame, isText, startsWith } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, lastIndexOfChar, stripPrefix, stripSuffix } from "../rust/buf.ts";
import { Cursor, with2 } from "../rust/lists.ts";
import { usizeOfInt } from "../rust/integers.ts";
import {
  B_BASE_FILE,
  B_COUNTER,
  B_FILE,
  B_FILE_NAME,
  B_HAS_ATTRIBUTE,
  B_HAS_BUILTIN,
  B_HAS_C_ATTRIBUTE,
  B_HAS_EMBED,
  B_HAS_EXTENSION,
  B_HAS_FEATURE,
  B_HAS_INCLUDE,
  B_HAS_INCLUDE_NEXT,
  B_INCLUDE_LEVEL,
  B_LINE,
  B_PRAGMA,
  COLON,
  D_ELSE,
  D_IMPORT,
  D_INCLUDE_NEXT,
} from "./constants.ts";
import { EOF, EOL, HASH, IDENT, IS_BEHIND_ELSE, JUST_ENTERED, KW0, LEX_GT, LEX_LT, LEX_NOT, LP } from "./constants-2.ts";
import { MOST_NESTED_INCLUDES, RP, SPACE, STR } from "./constants-3.ts";
import { TOK_END } from "./constants-4.ts";
import { AtKind } from "./records.ts";
import { Embedded, Failed } from "./records-2.ts";
import { Global } from "./records-3.ts";
import { PpFrame } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { BYTES_22, BYTES_2E_FRAMEWORK_2F_HEADERS, BYTES_2F_FRAMEWORKS_2F } from "./literals.ts";
import { EXPAND_BUILTIN_TABLE } from "./tables.ts";
import { OWN_HEADERS } from "./tables-3.ts";
import { lexTextAdd, tokHas, tokK, tokV, tokWithK, tokWithV } from "./lex.ts";
import { lexIdent, name, skipDirective } from "./lex-2.ts";
import { placeOf, spell } from "./lex-4.ts";
import { linkWith } from "./library.ts";
import {
  dropCtxs,
  eatLparen,
  embeddedDefault,
  errAt,
  fileDir,
  fileFramework,
  globalIsSameFile,
  globalOpenFile,
  isAbsolute,
  isDefined,
  isFeature,
  lexN,
  lineAt,
  nextX,
  presumedDefault,
  rawX,
} from "./pp.ts";
import { numTok, skipArgs } from "./pp-2.ts";
import { directive, ppCond, pragma } from "./pp-4.ts";
import { arm } from "./expr-4.ts";
import { knowsAttribute, versionOfAttribute } from "./decl.ts";
import { hash, linkReadFile } from "./link.ts";
import { isBuiltin } from "./builtin.ts";
import { checkSizes } from "./unit.ts";

export function expandBuiltin(tu: Tu, t: Ref<u64>): boolean {
  "use noinline";
  const sp = tu.idents[tokV(t.value)].special;
  let x: boolean;
  matched: {
    arm: {
      switch (sp) {
        case B_LINE: {
          const line = lineAt(tu, tu.file, tu.macroAt);
          x = numTok(tu, (line + tu.presumed.linesMore) >>> 0, t);
          break matched;
        }
        case B_COUNTER: {
          tu.counter++;
          x = numTok(tu, tu.counter - 1, t);
          break matched;
        }
        case B_INCLUDE_LEVEL: {
          x = numTok(tu, tu.levelsLeft + tu.frames.length, t);
          break matched;
        }
        case B_FILE: {
          if (tu.presumed.name !== 0) {
            t.value = tokWithV(tokWithK(t.value, STR), tu.presumed.name);
            x = false;
            break matched;
          }
          break arm;
        }
        case B_BASE_FILE:
        case B_FILE_NAME: {
          break arm;
        }
        case B_PRAGMA: {
          if (tu.collecting !== 0) {
            x = false;
            break matched;
          }
          pragmaOperator(tu);
          x = true;
          break matched;
        }
        case B_HAS_INCLUDE:
        case B_HAS_INCLUDE_NEXT: {
          if (!eatLparen(tu)) return false;
          const x2: [Buf, boolean] = headerName(tu);
          const name2 = x2[0];
          const quoted = x2[1];
          const found = findInclude(tu, name2.bytes(), quoted, sp === B_HAS_INCLUDE_NEXT) !== null;
          rawX(tu);
          x = numTok(tu, bitOf(found), t);
          break matched;
        }
        case B_HAS_EMBED: {
          if (!eatLparen(tu)) return false;
          const x2: Embedded | null = resource(tu);
          const state = x2 !== null ? 1 + bitOf(x2.bytes.length === 0) : 0;
          x = numTok(tu, state, t);
          break matched;
        }
        case B_HAS_C_ATTRIBUTE: {
          if (!eatLparen(tu)) return false;
          const names: Gc<u32[]> = [];
          for (;;) {
            const it: u64 = nextX(tu);
            if (tokK(it) === IDENT || tokK(it) >= KW0) {
              names.push(tokV(it));
            } else if (tokK(it) !== COLON) {
              break;
            }
          }
          let version: u32;
          if (names.length === 1) {
            const name2 = names[0];
            version = versionOfAttribute(tu, null, name2);
          } else if (names.length === 2) {
            const vendor = names[0];
            const name2 = names[1];
            version = versionOfAttribute(tu, vendor, name2);
          } else {
            version = 0;
          }
          x = numTok(tu, version, t);
          break matched;
        }
        default: {
          if (!eatLparen(tu)) return false;
          const a: u64 = rawX(tu);
          skipArgs(tu, true);
          let holds = tokK(a) === IDENT;
          if (holds) {
            let x2: boolean;
            switch (sp) {
              case B_HAS_BUILTIN: {
                x2 = isBuiltin(tu, tokV(a));
                break;
              }
              case B_HAS_ATTRIBUTE: {
                x2 = knowsAttribute(tu, tokV(a));
                break;
              }
              case B_HAS_FEATURE:
              case B_HAS_EXTENSION: {
                x2 = isFeature(name(tu, tokV(a)), tu.g.options.target);
                break;
              }
              default: {
                x2 = false;
              }
            }
            holds = x2;
          }
          const yes = holds;
          x = numTok(tu, bitOf(yes), t);
          break matched;
        }
      }
      unreachable();
    }
    const file = sp === B_BASE_FILE ? tu.main : tu.file;
    const literal = Buf.of(EXPAND_BUILTIN_TABLE);
    const file2 = tu.g.files[file];
    const ahead = sp === B_FILE_NAME ? fileDir(file2).length : 0;
    for (let i = ahead; i < file2.path.length; i++) {
      const c = file2.path.room[i];
      if (c === ch('"') || c === ch("\\")) {
        literal.pushAll(ch("\\"), c);
      } else if (c === 10) {
        literal.addText("\\n");
      } else {
        literal.push(c);
      }
    }
    t.value = tokWithV(tokWithK(t.value, STR), lexTextAdd(tu.g.text, [literal.bytes(), BYTES_22]));
    x = false;
  }
  return x;
}

export function unquoted(tu: Tu, string_: u64): Buf {
  const all = spell(tu, string_);
  const all2: Gc<u8[]> = [];
  let skips = true;
  for (const item of all) {
    if (skips && item !== ch('"')) continue;
    skips = false;
    all2.push(item);
  }
  const literal = new Cursor<u8>(all2);
  const text = new Buf();
  literal.next();
  for (;;) {
    const x: u8 | null = literal.next();
    if (!(x !== null && x !== ch('"'))) break;
    const x2: u8 | null = x === ch("\\") ? literal.next() : x;
    if (x2 !== null) text.push(x2);
  }
  return text;
}

export function pragmaOperator(tu: Tu): void {
  const operand: u64 = eatLparen(tu) ? nextX(tu) : TOK_END;
  if (tokK(operand) !== STR || tokK(rawX(tu)) !== RP) {
    return errAt(tu, { kind: AtKind.Macro }, "_Pragma takes a string in parentheses");
  }
  const text = unquoted(tu, operand);
  const macros = tu.macros.length;
  const macros2 = tu.pushed.length;
  const macros3 = tu.macLimit;
  const at = lexTextAdd(tu.g.text, [text.bytes()]);
  const old = tu.p;
  tu.p = at;
  let result: true | Failed;
  try {
    pragma(tu, false);
    result = true;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  tu.p = old;
  if (result instanceof Failed) throw result;
  if (!(macros === tu.macros.length && macros2 === tu.pushed.length && macros3 === tu.macLimit)) {
    if (tu.depth !== 0 && !tu.g.expandsBodies) {
      return errAt(tu, { kind: AtKind.Macro }, "unsupported: this _Pragma in a function");
    }
    forgetBatch(tu);
  }
}

/** What has been read ahead may hold the name of a new macro. */
export function forgetBatch(tu: Tu): void {
  let next: u32;
  let ce: u32;
  if (tu.ctxs.length > 0) {
    const outermost = tu.ctxs[0];
    const old = outermost.cp;
    outermost.cp = outermost.ce;
    next = old;
    ce = outermost.ce;
  } else {
    const old = tu.cp;
    tu.cp = tu.ce;
    next = old;
    ce = tu.ce;
  }
  if (next !== ce) {
    const t = tu.toks[next];
    tu.p = placeOf(tu, t) - bitOf(tokHas(t, SPACE));
    return;
  }
}

export function findInclude(tu: Tu, name: Bytes, quoted: boolean, next: boolean): [u32, i32] | null {
  const g = tu.g;
  if (isAbsolute(name)) {
    const x: u32 | null = globalOpenFile(g, name);
    return x !== null ? [x, -1] : null;
  }
  const path = new Buf(128);
  if (quoted && !next) {
    if (tu.p >= g.files[tu.file].start) path.add(fileDir(g.files[tu.file]));
    path.add(name);
    const f: u32 | null = globalOpenFile(g, path.bytes());
    if (f !== null) return [f, -1];
  }
  const first = next ? tu.dir + 1 : 0;
  const behindAll = g.includeDirs.length;
  let found: [u32, i32] | null = null;
  for (let item = first; item < behindAll; item++) {
    path.length = 0;
    path.add(g.includeDirs[usizeOfInt(item)].bytes());
    path.add(name);
    const x: u32 | null = globalOpenFile(g, path.bytes());
    if (x !== null) {
      found = [x, item];
      break;
    }
  }
  if (found !== null || first > behindAll) return found;
  const x: u32 | null = findInFrameworks(tu, name);
  if (x === null) return null;
  return [x, behindAll];
}

/** `<A/b.h>` is `A.framework/Headers/b.h`. A framework may have others inside. */
export function findInFrameworks(tu: Tu, name: Bytes): u32 | null {
  "use cold";
  const g = tu.g;
  const x: usize | null = indexOfChar(name, ch("/"));
  if (x === null) return null;
  const framework = name.subarray(0, x);
  const header = name.subarray(x);
  const framework2 = framework;
  const header2 = header;
  const rest = concat(framework2, BYTES_2E_FRAMEWORK_2F_HEADERS, header2);
  const all: Gc<u32[]> = [];
  for (let i = tu.frames.length - 1; i >= 0; i--) {
    all.push(tu.frames[i].file);
  }
  const includers = new Cursor<u32>(all);
  const inside = (g2: Global, file: u32): u32 | null => {
    const x2: Bytes | null = fileFramework(g2.files[file]);
    if (x2 === null) return null;
    return globalOpenFile(g2, concat(x2, BYTES_2F_FRAMEWORKS_2F, rest.bytes()).bytes());
  };
  const end = g.frameworkDirs.length;
  let found: u32 | null = null;
  for (let item = 0; item < end; item++) {
    const x2: u32 | null = globalOpenFile(g, concat(g.frameworkDirs[item].bytes(), rest.bytes()).bytes());
    if (x2 !== null) {
      found = x2;
      break;
    }
  }
  const x2: u32 | null = found !== null ? found : inside(g, tu.file);
  let x3: u32 | null;
  if (x2 !== null) {
    x3 = x2;
  } else {
    let found2: u32 | null = null;
    for (;;) {
      const item = includers.next();
      if (item === null) break;
      const x4: u32 | null = inside(g, item);
      if (x4 !== null) {
        found2 = x4;
        break;
      }
    }
    x3 = found2;
  }
  return x3;
}

export function headerName(tu: Tu): [Buf, boolean] {
  if (tu.ctxs.length === 0) {
    const s = tu.g.text.bytes();
    let p: usize = tu.p;
    while (s[p] === ch(" ") || s[p] === 9) {
      p++;
    }
    if (s[p] === ch("<") || s[p] === ch('"')) {
      const close = s[p] === ch("<") ? ch(">") : ch('"');
      let q: usize = p + 1;
      while (s[q] !== close && s[q] !== 10 && s[q] !== 0) {
        q++;
      }
      if (s[q] !== close) {
        return errAt(tu, { kind: AtKind.Text }, "unterminated name of a file");
      }
      tu.p = q + 1;
      return [Buf.of(s.subarray(p + 1, q)), close === ch('"')];
    }
  }
  const t: u64 = nextX(tu);
  if (tokK(t) === STR) {
    const s: Bytes = spell(tu, t);
    return [Buf.of(s.subarray(1, Math.max(s.length, 2) - 1)), true];
  }
  if (tokK(t) !== LEX_LT) {
    return errAt(tu, { kind: AtKind.Text }, '"file" or <file> expected');
  }
  const name = new Buf();
  for (;;) {
    const t2: u64 = nextX(tu);
    if (tokK(t2) === LEX_GT) return [name, false];
    if (tokK(t2) === EOL || tokK(t2) === EOF) {
      return errAt(tu, { kind: AtKind.Text }, "unterminated name of a file");
    }
    name.add(spell(tu, t2));
  }
}

export function pushFrame(tu: Tu): void {
  const x = tu.p;
  const x2 = tu.file;
  const x3 = tu.dir;
  const x4 = tu.guard;
  const x5 = tu.guardDepth;
  const x6 = tu.conds.length >>> 0;
  const old = tu.presumed;
  tu.presumed = presumedDefault();
  tu.frames.push(new PpFrame(x, x2, x3, x4, x5, x6, old));
}

export function enterFile(tu: Tu, f: u32, dir: i32): void {
  pushFrame(tu);
  tu.once.push((f | JUST_ENTERED) >>> 0);
  tu.file = f;
  tu.dir = dir;
  tu.guard = 0;
  tu.p = tu.g.files[f].start - 1;
  const t: u64 = lexN(tu);
  tu.atFileStart = tokK(t) === HASH ? tu.p : 0;
  tu.p = tokK(t) === HASH ? tu.p : tu.g.files[f].start - 1;
  if (tokK(t) === HASH) directive(tu);
}

export function startWithoutPrelude(tu: Tu, f: u32): void {
  tu.main = f;
  tu.file = f;
  tu.dir = -1;
  tu.p = tu.g.files[f].start - 1;
}

export function startMain(tu: Tu, f: u32): void {
  startWithoutPrelude(tu, f);
  tu.frames.push(new PpFrame(tu.p, f, -1, 0, 0, 0, presumedDefault()));
  tu.p = tu.g.prelude;
}

export function popFile(tu: Tu): boolean {
  "use noinline";
  if (hasGroupOpen(tu)) {
    return errAt(tu, { kind: AtKind.Text }, "unterminated #if");
  }
  if (tu.frames.length === 0) return false;
  const f = tu.frames.pop()!;
  tu.p = f.p;
  tu.file = f.file;
  tu.dir = f.dir;
  tu.guard = f.guard;
  tu.guardDepth = f.guardDepth;
  tu.presumed = f.presumed;
  return true;
}

/** In this file. */
export function hasGroupOpen(tu: Tu): boolean {
  return tu.conds.length >>> 0 !== (tu.frames.length > 0 ? tu.frames[tu.frames.length - 1].conds : 0);
}

/** A body that is read late may start inside of a group. */
export function requireOpenGroup(tu: Tu): void {
  if (!hasGroupOpen(tu) && tu.macLimit === 0xffffffff) {
    return errAt(tu, { kind: AtKind.Text }, "there is no #if ahead of this");
  }
}

export function noteAlternative(tu: Tu, directive: u8): void {
  const last = tu.conds.length - 1;
  if ((tu.conds.room[last] & IS_BEHIND_ELSE) !== 0) {
    return errAt(tu, { kind: AtKind.Text }, "there is an #else ahead of this");
  }
  const last2 = tu.conds.length - 1;
  tu.conds.room[last2] |= bitOf(directive === D_ELSE) * IS_BEHIND_ELSE;
  if (tu.guardDepth + 1 === tu.conds.length >>> 0) tu.guard = 0;
}

export function otherDirective(tu: Tu, t: u64): void {
  "use cold";
  const startOfFile = tu.g.files[tu.file].start;
  const k = tokK(t);
  let isAllowed: boolean;
  if (k === IDENT) {
    const x: Bytes = name(tu, tokV(t));
    if (isText(x, "sccs") || isText(x, "assert") || isText(x, "unassert")) {
      isAllowed = true;
    } else {
      isAllowed = false;
    }
  } else if (k === LEX_NOT) {
    isAllowed = tu.p === startOfFile + 2;
  } else {
    isAllowed = k === EOL;
  }
  if (!isAllowed && !tu.asm.isFileOfAssembly) {
    return errAt(tu, { kind: AtKind.Text }, "unknown directive");
  }
  endLine(tu);
}

export function endLine(tu: Tu): void {
  let x: boolean = false;
  const lent = new Ref<boolean>(x);
  const result = skipDirective(tu.g.text.bytes(), tu.p, lent);
  x = lent.value;
  tu.p = result;
}

export function include(tu: Tu, directive: u8): void {
  const x: [Buf, boolean] = headerName(tu);
  const name = x[0];
  const quoted = x[1];
  dropCtxs(tu);
  endLine(tu);
  tu.inDirective = false;
  const x2: [u32, i32] | null = findInclude(tu, name.bytes(), quoted, directive === D_INCLUDE_NEXT);
  if (x2 === null) {
    let message: string = `could not find "${latin1(name.bytes())}"`;
    if (isText(name.bytes(), "napi.h")) message += ', which is for C++. Node-API for C is in "node_api.h"';
    return errAt(tu, { kind: AtKind.Text }, message);
  }
  const f = x2[0];
  const dir = x2[1];
  if (tu.frames.length > MOST_NESTED_INCLUDES) {
    return errAt(tu, { kind: AtKind.Text }, "#include is nested too deeply");
  }
  const guard = tu.g.files[f].guard;
  let holds = guard !== 0;
  if (holds) {
    const id = lexIdent(tu, guard)[0];
    holds = isDefined(tu, id);
  }
  const isGuarded = holds;
  const x3 = tu.onceHidden;
  const imports = directive === D_IMPORT;
  const from = x3[0];
  const to = x3[1];
  let isDone: boolean = isGuarded || (imports && globalIsSameFile(tu.g, tu.file, f));
  const end = imports ? tu.frames.length : 0;
  for (let i = 0; i < end; i++) {
    isDone = isDone || globalIsSameFile(tu.g, tu.frames[i].file, f);
  }
  const end2 = tu.once.length;
  for (let i = 0; i < end2; i++) {
    const it = tu.once[i];
    const counts = (i < from || i >= to) && (imports || (it & JUST_ENTERED) === 0);
    isDone = isDone || (counts && globalIsSameFile(tu.g, it & ~JUST_ENTERED, f));
  }
  if (imports) tu.once.push(f);
  if (isDone) return;
  const g = tu.g;
  if (usizeOfInt(dir) === g.includeDirs.length) {
    const framework: Bytes | null = fileFramework(g.files[f]);
    if (framework !== null) {
      const x4: usize | null = lastIndexOfChar(framework, ch("/"));
      const start = x4 !== null ? x4 + 1 : 0;
      linkWith(g.link, framework.subarray(start), null);
    }
  }
  checkSizes(tu);
  tu.includes++;
  enterFile(tu, f, dir);
}

/** Up to the parenthesis that closes, which has been opened. */
export function spellingOfClause(tu: Tu): Buf {
  const text = new Buf();
  let depth: i32 = 1;
  for (;;) {
    const t: u64 = rawX(tu);
    depth += bitOf(tokK(t) === LP) - bitOf(tokK(t) === RP);
    if (depth === 0) return text;
    if (tokK(t) === EOL || tokK(t) === EOF) {
      return errAt(tu, { kind: AtKind.Text }, "')' expected");
    }
    text.add(spell(tu, t));
    text.push(ch(" "));
  }
}

/** What `#embed` and `__has_embed` name. None if there is no such file, or no such parameter. */
export function resource(tu: Tu): Embedded | null {
  "use cold";
  const x: [Buf, boolean] = headerName(tu);
  const name = x[0];
  const quoted = x[1];
  const it = embeddedDefault();
  let range: [usize, usize] = [0, USIZE_MAX];
  let isKnown: boolean = true;
  for (;;) {
    let t: u64 = rawX(tu);
    if (tokK(t) !== IDENT) break;
    const parameter = new Buf();
    while (tokK(t) === IDENT || tokK(t) === COLON) {
      const word: Bytes = spell(tu, t);
      const x2: Bytes | null = stripPrefix(word, "__");
      const bare: Bytes | null = x2 !== null ? stripSuffix(x2, "__") : null;
      parameter.add(bare ?? word);
      t = rawX(tu);
    }
    if (tokK(t) !== LP) {
      isKnown = false;
      break;
    }
    if (isText(parameter.bytes(), "limit") || isText(parameter.bytes(), "gnu::offset") || isText(parameter.bytes(), "clang::offset")) {
      const outer2 = tu.ptok;
      tu.ptok = nextX(tu);
      const x2 = ppCond(tu).v;
      const number: usize | null = x2 >= 0n && x2 <= 0x7fffffffffffn ? int(x2) : null;
      const old = tu.ptok;
      tu.ptok = outer2;
      const x3 = tokK(old);
      if (!(number !== null && x3 === RP)) {
        return errAt(tu, { kind: AtKind.Text }, "bad parameter of #embed");
      }
      const at = bitOf(isText(parameter.bytes(), "limit"));
      range = with2(range, at, number);
    } else if (isText(parameter.bytes(), "prefix")) {
      it.prefix = spellingOfClause(tu);
    } else if (isText(parameter.bytes(), "suffix")) {
      it.suffix = spellingOfClause(tu);
    } else if (isText(parameter.bytes(), "if_empty")) {
      it.ifEmpty = spellingOfClause(tu);
    } else {
      spellingOfClause(tu);
      isKnown = false;
    }
  }
  const g = tu.g;
  const here: Bytes | null = quoted ? fileDir(g.files[tu.file]) : null;
  const x2 = isAbsolute(name.bytes());
  let directories: Gc<Bytes[]>;
  if (x2) {
    directories = [NOTHING];
  } else {
    const all = here !== null ? [here] : [];
    const all2: Gc<Bytes[]> = [];
    for (const item of all) {
      all2.push(item);
    }
    for (const item of g.includeDirs) {
      if (!!startsWith(item.bytes(), OWN_HEADERS)) continue;
      all2.push(item.bytes());
    }
    const all3 = all2;
    directories = all3;
  }
  let found: [Buf, Buf] | null = null;
  for (const item of directories) {
    const f = (directory: Bytes): [Buf, Buf] | null => {
      const path = concat(directory, name.bytes());
      const x3: Buf | null = linkReadFile(g.link, path.bytes());
      if (x3 === null) return null;
      return [x3, path];
    };
    const x3: [Buf, Buf] | null = f(item);
    if (x3 !== null) {
      found = x3;
      break;
    }
  }
  if (!(found !== null && isKnown)) return null;
  const bytes = found[0];
  const path = found[1];
  if (!g.link.objects.files.some(x3 => isSame(x3[0].bytes(), path.bytes()))) g.link.objects.files.push([path, hash(bytes.bytes())]);
  const from = range[0];
  const count = Math.min(bytes.length - from, range[1]);
  const all = new Buf();
  for (let i = 0; i < count; i++) {
    all.push(bytes.room[from + i]);
  }
  it.bytes = all;
  return it;
}
