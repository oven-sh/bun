// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, u64, wrapI64, wrapU64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { NOTHING, isAsciiDigit, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { fourBytes, repeated, trimAscii, twoBytes } from "../rust/buf.ts";
import { lastPositionFrom, remove } from "../rust/lists.ts";
import {
  saturatingAddI32,
  saturatingMulI32,
  wrappingDivI64,
  wrappingRemI64,
  wrappingShlI64,
  wrappingShrI64,
  wrappingShrU64,
} from "../rust/integers.ts";
import {
  AMP,
  ANDAND,
  ASSIGN,
  AT_OPTIMIZE,
  BAR,
  CARET,
  COLON,
  D_DEFINE,
  D_ELIF,
  D_ELIFDEF,
  D_ELIFNDEF,
  D_ELSE,
  D_EMBED,
  D_ENDIF,
  D_ERROR,
  D_IDENT,
  D_IF,
  D_IFDEF,
  D_IFNDEF,
  D_IMPORT,
  D_INCLUDE,
  D_INCLUDE_NEXT,
} from "./constants.ts";
import {
  D_LINE,
  D_PRAGMA,
  D_UNDEF,
  D_WARNING,
  EOF,
  EOL,
  GE,
  IDENT,
  LE,
  LEX_EQ,
  LEX_GT,
  LEX_LT,
  LEX_NE,
  LEX_SHL,
  LEX_SHR,
} from "./constants-2.ts";
import { MINUS, MOST_BYTES_OF_TEXT, M_FN, M_OBJ, M_UNDEF, NUM, OROR, PERCENT, PLUS, QUEST, RP, SLASH, STAR, STR } from "./constants-3.ts";
import {
  S_CLANG,
  S_COMMENT,
  S_CONST_SEG,
  S_DATA_SEG,
  S_DEFINED,
  S_GCC,
  S_ONCE,
  S_PACK,
  S_POP,
  S_POP_MACRO,
  S_PUSH,
  S_PUSH_MACRO,
} from "./constants-4.ts";
import { AtKind } from "./records.ts";
import { DeclSectionKind, Embedded } from "./records-2.ts";
import { PpVal } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_A } from "./literals.ts";
import { BYTES_OPTIMIZE_20 } from "./literals-2.ts";
import { identLengthOfName, lexTextAdd, tokK, tokV } from "./lex.ts";
import { lexIdent, name, skipDirective, skipToDirective } from "./lex-2.ts";
import { lexD, spell } from "./lex-4.ts";
import { sectionNamed } from "./object-sets.ts";
import { linkWith } from "./library.ts";
import { pragmaForFeatures } from "./features.ts";
import { addMacro, dropCtxs, err, errAt, fileDir, isDefined, lexN, lineAt, macOf, nextX } from "./pp.ts";
import { endLine, include, noteAlternative, otherDirective, pushFrame, requireOpenGroup, resource, unquoted } from "./pp-3.ts";
import { parseInt, ppUnary } from "./pp-5.ts";
import { prec } from "./expr.ts";
import { arm } from "./expr-4.ts";
import { weaken } from "./decl-4.ts";

export function embed(tu: Tu): void {
  "use cold";
  const resource2: Embedded | null = resource(tu);
  dropCtxs(tu);
  endLine(tu);
  tu.inDirective = false;
  if (resource2 === null) {
    return errAt(tu, { kind: AtKind.Text }, "could not embed this");
  }
  if (tu.g.text.length + resource2.bytes.length * 4 > MOST_BYTES_OF_TEXT) {
    return errAt(tu, { kind: AtKind.Text }, "the file is too large");
  }
  let text: Buf = resource2.ifEmpty;
  if (resource2.bytes.length !== 0) {
    text = resource2.prefix;
    text.reserve(resource2.bytes.length * 4);
    for (const c of resource2.bytes.bytes()) {
      const digits: Bytes = fourBytes(
        0 + Math.trunc(c / 100) + ch("0"),
        ((0 + Math.trunc(c / 10)) % 10) + ch("0"),
        (c % 10) + ch("0"),
        ch(","),
      );
      text.add(digits.subarray(bitOf(c < 100) + bitOf(c < 10), 4));
    }
    text.length > 0 ? text.pop() : null;
    text.push(ch(" "));
    text.add(resource2.suffix.bytes());
  }
  pushFrame(tu);
  const next = lexTextAdd(tu.g.text, [BYTES_A, text.bytes()]);
  tu.p = next;
  tu.block = 0;
}

/** `p` is behind the `#`. Leaves it at the end of a line. */
export function directive(tu: Tu): void {
  "use noinline";
  const first = tu.p === tu.atFileStart;
  const t: u64 = lexD(tu);
  if (tokK(t) === NUM) {
    tu.inDirective = true;
    line(tu, t);
    return;
  }
  if (tokK(t) !== IDENT) {
    otherDirective(tu, t);
    return;
  }
  const d = tu.idents[tokV(t)].special;
  switch (d) {
    case D_DEFINE: {
      const n: u64 = macroName(tu);
      if (tu.idents[tokV(n)].special === S_DEFINED) {
        return errAt(tu, { kind: AtKind.Text }, "defined cannot be the name of a macro");
      }
      const isFn = tu.g.text.room[tu.p] === ch("(");
      const at = tu.p >>> 0;
      let unbalanced: boolean = false;
      const lent = new Ref<boolean>(unbalanced);
      const result = skipDirective(tu.g.text.bytes(), tu.p, lent);
      unbalanced = lent.value;
      tu.p = result;
      if (unbalanced && tu.dir < tu.g.firstSystemDir && tu.macLimit === 0xffffffff) tu.unbalanced.push(tokV(n));
      addMacro(tu, tokV(n), isFn ? M_FN : M_OBJ, at);
      break;
    }
    case D_UNDEF: {
      const n: u64 = macroName(tu);
      addMacro(tu, tokV(n), M_UNDEF, 0);
      endLine(tu);
      break;
    }
    case D_IFDEF:
    case D_IFNDEF: {
      const n: u64 = macroName(tu);
      const nameAt = first ? (tu.p - identLengthOfName(tu.idents[tokV(n)])) >>> 0 : 0;
      const yes = isDefined(tu, tokV(n)) === (d === D_IFDEF);
      endLine(tu);
      if (first && d === D_IFNDEF) {
        tu.guard = nameAt;
        tu.guardDepth = tu.conds.length >>> 0;
      }
      tu.conds.push(bitOf(yes));
      if (!yes) skipGroup(tu);
      break;
    }
    case D_IF: {
      const yes = evalIf(tu);
      tu.conds.push(bitOf(yes));
      if (!yes) skipGroup(tu);
      break;
    }
    case D_ELIF:
    case D_ELSE:
    case D_ELIFDEF:
    case D_ELIFNDEF: {
      requireOpenGroup(tu);
      if (tu.conds.length === 0) tu.conds.push(1);
      noteAlternative(tu, d);
      skipGroup(tu);
      break;
    }
    case D_ENDIF: {
      requireOpenGroup(tu);
      endif(tu);
      break;
    }
    case D_INCLUDE:
    case D_INCLUDE_NEXT:
    case D_IMPORT: {
      tu.inDirective = true;
      include(tu, d);
      break;
    }
    case D_EMBED: {
      tu.inDirective = true;
      embed(tu);
      break;
    }
    case D_ERROR: {
      const lent = new Ref<boolean>(false);
      const text: Bytes = tu.g.text.room.subarray(tu.p, skipDirective(tu.g.text.bytes(), tu.p, lent));
      return errAt(tu, { kind: AtKind.Text }, `#error ${latin1(trimAscii(text))}`);
    }
    case D_PRAGMA: {
      pragma(tu, true);
      break;
    }
    case D_LINE: {
      tu.inDirective = true;
      const number: u64 = nextX(tu);
      line(tu, number);
      break;
    }
    case D_WARNING:
    case D_IDENT: {
      endLine(tu);
      break;
    }
    default: {
      otherDirective(tu, t);
    }
  }
}

export function line(tu: Tu, number: u64): void {
  const name: u64 = nextX(tu);
  const isDigit2 = (it: u8): boolean => isAsciiDigit(it) || it === ch("'");
  let holds = tokK(number) === NUM;
  if (holds) {
    const all = spell(tu, number);
    holds = all.every(x => isDigit2(x));
  }
  const isSound = holds && (tokK(name) === EOL || startsWithText(spell(tu, name), '"'));
  if (!isSound && (tokK(number) !== NUM || !tu.asm.isFileOfAssembly)) return err(tu, "bad #line");
  dropCtxs(tu);
  tu.inDirective = false;
  endLine(tu);
  if (tokK(name) === STR) tu.presumed = tu.presumed.withName(tokV(name));
  const all = spell(tu, number);
  let sum: i32 = 0;
  for (const item of all) {
    if (!isAsciiDigit(item)) continue;
    sum = saturatingAddI32(saturatingMulI32(sum, 10), item - ch("0"));
  }
  const next = sum - (lineAt(tu, tu.file, tu.p) | 0) - 1;
  tu.presumed = tu.presumed.withLinesMore(next);
}

export function endif(tu: Tu): void {
  endLine(tu);
  if (tu.conds.length === 0) return;
  tu.conds.pop();
  if (tu.guard !== 0 && tu.guardDepth === tu.conds.length >>> 0) {
    const p = tu.p;
    if (tokK(lexN(tu)) === EOF) tu.g.files[tu.file].guard = tu.guard;
    tu.p = p;
    tu.guard = 0;
    return;
  }
}

/** Skips to the next group that is switched on, or past the #endif. */
export function skipGroup(tu: Tu): void {
  let depth: i32 = 0;
  for (;;) {
    tu.p = skipToDirective(tu.g.text.bytes(), tu.p);
    if (tu.g.text.room[tu.p] === 0) {
      return errAt(tu, { kind: AtKind.Text }, "unterminated #if");
    }
    if (tu.g.text.room[tu.p] === ch("d")) continue;
    const t: u64 = lexD(tu);
    if (tokK(t) !== IDENT) continue;
    const d = tu.idents[tokV(t)].special;
    matched: {
      switch (d) {
        case D_IF:
        case D_IFDEF:
        case D_IFNDEF: {
          depth++;
          break matched;
        }
        case D_ENDIF: {
          if (depth === 0) {
            endif(tu);
            return;
          }
          depth--;
          break matched;
        }
        case D_ELIF:
        case D_ELSE:
        case D_ELIFDEF:
        case D_ELIFNDEF: {
          if (depth === 0) {
            noteAlternative(tu, d);
            const last = tu.conds.length - 1;
            if ((tu.conds.room[last] & 1) !== 0) continue;
            let yes: boolean;
            if (d === D_ELIF) {
              yes = evalIf(tu);
            } else if (d === D_ELSE) {
              yes = true;
            } else {
              const n: u64 = macroName(tu);
              yes = isDefined(tu, tokV(n)) === (d === D_ELIFDEF);
            }
            if (yes) {
              const last2 = tu.conds.length - 1;
              tu.conds.room[last2] |= 1;
              endLine(tu);
              return;
            }
            break matched;
          }
          break;
        }
      }
    }
  }
}

export function numberDefinedAs(tu: Tu, id: u32): u64 | null {
  const m = tu.macros[macOf(tu, tu.idents[id].mac)].copy();
  if (m.kind !== M_OBJ) return null;
  const old = tu.p;
  tu.p = m.src;
  const value: u64 = lexD(tu);
  tu.p = old;
  return tokK(value) === NUM ? value : null;
}

export function stringsOfPragma(tu: Tu, isDirective: boolean): Buf {
  const text = new Buf();
  tu.inDirective = isDirective;
  for (;;) {
    const t: u64 = isDirective ? nextX(tu) : lexD(tu);
    if (tokK(t) !== STR) break;
    const buffer = unquoted(tu, t);
    text.add(buffer.bytes());
  }
  if (isDirective) {
    dropCtxs(tu);
    tu.inDirective = false;
  }
  return text;
}

export function macroName(tu: Tu): u64 {
  const t: u64 = lexD(tu);
  if (tokK(t) !== IDENT) {
    return errAt(tu, { kind: AtKind.Text }, "macro name expected");
  }
  return t;
}

export function pragma(tu: Tu, isDirective: boolean): void {
  const t: u64 = lexD(tu);
  if (tokK(t) === IDENT) {
    const sp = tu.idents[tokV(t)].special;
    matched: {
      switch (sp) {
        case S_ONCE: {
          tu.once.push(tu.file);
          break matched;
        }
        case S_PUSH_MACRO:
        case S_POP_MACRO: {
          lexD(tu);
          const name2: u64 = lexD(tu);
          if (tokK(name2) !== STR) {
            return errAt(tu, { kind: AtKind.Text }, "string expected");
          }
          const id = lexIdent(tu, tokV(name2) + 1)[0];
          const now = macOf(tu, tu.idents[id].mac);
          if (sp === S_PUSH_MACRO) {
            tu.pushed.push([id, now]);
          } else {
            const pushed: usize | null = lastPositionFrom(0, tu.pushed.length, i => tu.pushed[i][0] === id);
            const m = tu.macros[pushed !== null ? remove(tu.pushed, pushed)[1] : now].copy();
            addMacro(tu, id, m.kind, m.src);
          }
          break matched;
        }
        case S_GCC:
        case S_CLANG: {
          pragmaForFeatures(tu, sp === S_GCC, NOTHING);
          break matched;
        }
        case AT_OPTIMIZE: {
          pragmaForFeatures(tu, false, BYTES_OPTIMIZE_20);
          break matched;
        }
        case S_PACK: {
          lexD(tu);
          let t2: u64 = lexD(tu);
          let n: u8 = tu.g.options.pack;
          let set: boolean = true;
          while (tokK(t2) !== RP && tokK(t2) !== EOL) {
            if (tokK(t2) === NUM) {
              n = int(parseInt(tu, tokV(t2))[0] & 255n);
              if ((n & ((n - 1) & 255)) !== 0) {
                return errAt(tu, { kind: AtKind.Text }, "alignment is not a power of two");
              }
              set = true;
            } else {
              if (tokK(t2) === IDENT) {
                const value: u64 | null = numberDefinedAs(tu, tokV(t2));
                if (value !== null) {
                  t2 = value;
                  continue;
                }
              }
              if (tokK(t2) === IDENT && tu.idents[tokV(t2)].special === S_PUSH) {
                tu.packs.push([tu.pack, tu.packPushed]);
                tu.packPushed = tu.packs.length;
                set = false;
              } else if (tokK(t2) === IDENT && tu.idents[tokV(t2)].special === S_POP) {
                let lhs: u8;
                let lhs2: u32;
                if (tu.packPushed === 0) {
                  lhs = tu.g.options.pack;
                  lhs2 = 0;
                } else {
                  const number = tu.packPushed;
                  const pair: [u8, u32] = tu.packs[number - 1];
                  lhs = pair[0];
                  lhs2 = pair[1];
                }
                tu.pack = lhs;
                tu.packPushed = lhs2;
                set = false;
              }
            }
            t2 = lexD(tu);
          }
          if (set) tu.pack = n;
          break matched;
        }
        case S_COMMENT: {
          const x: u64 = lexD(tu);
          const kind: u64 = lexD(tu);
          const x2: u64 = lexD(tu);
          if (tokK(kind) === IDENT && isText(name(tu, tokV(kind)), "lib")) {
            const name2 = stringsOfPragma(tu, isDirective);
            const file = tu.file;
            const g = tu.g;
            linkWith(g.link, name2.bytes(), fileDir(g.files[file]));
          }
          break matched;
        }
        case S_DATA_SEG:
        case S_CONST_SEG: {
          tu.section = { kind: DeclSectionKind.Other };
          for (;;) {
            const t2: u64 = lexD(tu);
            const x = tokK(t2);
            if (x === STR) {
              const name2 = unquoted(tu, t2);
              tu.section = sectionNamed(tu.g.link, name2.bytes());
              break;
            }
            if (x === RP || x === EOL) break;
          }
          break matched;
        }
      }
      if (isText(name(tu, tokV(t)), "STDC")) {
        pragmaForFeatures(tu, false, NOTHING);
        break matched;
      }
      const x2: Bytes = name(tu, tokV(t));
      if (isText(x2, "fenv_access") || isText(x2, "float_control")) {
        pragmaForFeatures(tu, false, concat(name(tu, tokV(t)), BYTES_20).bytes());
        break matched;
      }
      if (isText(name(tu, tokV(t)), "weak")) {
        const name2: u64 = lexD(tu);
        const equals: u64 = lexD(tu);
        const other: u64 = lexD(tu);
        const x = tokK(name2);
        const x3 = tokK(equals);
        const x4 = tokK(other);
        if (x === IDENT && x3 === ASSIGN && x4 === IDENT) {
          tu.weakAliases.push([tokV(name2), tokV(other)]);
        } else if (x === IDENT) {
          weaken(tu, tokV(name2));
        }
        break matched;
      }
      if (isText(name(tu, tokV(t)), "redefine_extname")) {
        const old: u64 = lexD(tu);
        const new_: u64 = lexD(tu);
        if (isSame(twoBytes(tokK(old), tokK(new_)), repeated(IDENT, 2))) tu.externalNames.push([tokV(old), tokV(new_)]);
        break matched;
      }
    }
  }
  endLine(tu);
}

export function evalIf(tu: Tu): boolean {
  tu.inDirective = true;
  const saved = tu.ptok;
  tu.ptok = nextX(tu);
  const v = ppCond(tu);
  if (tokK(tu.ptok) !== EOL) return err(tu, "bad #if");
  tu.ptok = saved;
  tu.inDirective = false;
  return v.v !== 0n;
}

export function ppCond(tu: Tu): PpVal {
  const c = ppBinary(tu, 1);
  if (tokK(tu.ptok) !== QUEST) return c;
  tu.ptok = nextX(tu);
  const a = ppUnless(tu, c.v === 0n, 0);
  if (tokK(tu.ptok) !== COLON) return err(tu, "bad #if");
  tu.ptok = nextX(tu);
  const b = ppUnless(tu, c.v !== 0n, 0);
  return new PpVal(c.v !== 0n ? a.v : b.v, a.u || b.u);
}

export function ppUnless(tu: Tu, isDecided: boolean, min: u8): PpVal {
  tu.conditionsDecided += bitOf(isDecided);
  const v = min === 0 ? ppCond(tu) : ppBinary(tu, min);
  tu.conditionsDecided -= bitOf(isDecided);
  return v;
}

export function ppBinary(tu: Tu, min: u8): PpVal {
  let l: PpVal = ppUnary(tu);
  for (;;) {
    const k = tokK(tu.ptok);
    const prec2 = prec(k);
    if (prec2 < min) return l;
    tu.ptok = nextX(tu);
    const isDecided = (k === ANDAND && l.v === 0n) || (k === OROR && l.v !== 0n);
    const r = ppUnless(tu, isDecided, prec2 + 1);
    const u = l.u || r.u;
    const a = l.v;
    const b = r.v;
    const flag = (x: boolean): PpVal => new PpVal(i64(bitOf(x)), false);
    let x: PpVal;
    matched: {
      arm: {
        switch (k) {
          case STAR: {
            x = new PpVal(wrapI64(a * b), u);
            break matched;
          }
          case SLASH: {
            if (b === 0n && tu.conditionsDecided === 0) break arm;
            if (b === 0n) {
              x = new PpVal(0n, u);
              break matched;
            }
            x = new PpVal(u ? wrapI64(wrapU64(a) / wrapU64(b)) : wrappingDivI64(a, b), u);
            break matched;
          }
          case PERCENT: {
            if (b === 0n && tu.conditionsDecided === 0) break arm;
            if (b === 0n) {
              x = new PpVal(0n, u);
              break matched;
            }
            x = new PpVal(u ? wrapI64(wrapU64(a) % wrapU64(b)) : wrappingRemI64(a, b), u);
            break matched;
          }
          case PLUS: {
            x = new PpVal(wrapI64(a + b), u);
            break matched;
          }
          case MINUS: {
            x = new PpVal(wrapI64(a - b), u);
            break matched;
          }
          case LEX_SHL: {
            x = new PpVal(wrappingShlI64(a, int(b & 0xffffffffn)), l.u);
            break matched;
          }
          case LEX_SHR: {
            x = new PpVal(l.u ? wrapI64(wrappingShrU64(wrapU64(a), int(b & 0xffffffffn))) : wrappingShrI64(a, int(b & 0xffffffffn)), l.u);
            break matched;
          }
          case AMP: {
            x = new PpVal(a & b, u);
            break matched;
          }
          case CARET: {
            x = new PpVal(a ^ b, u);
            break matched;
          }
          case BAR: {
            x = new PpVal(a | b, u);
            break matched;
          }
          case LEX_LT: {
            x = flag(u ? wrapU64(a) < wrapU64(b) : a < b);
            break matched;
          }
          case LEX_GT: {
            x = flag(u ? wrapU64(a) > wrapU64(b) : a > b);
            break matched;
          }
          case LE: {
            x = flag(u ? wrapU64(a) <= wrapU64(b) : a <= b);
            break matched;
          }
          case GE: {
            x = flag(u ? wrapU64(a) >= wrapU64(b) : a >= b);
            break matched;
          }
          case LEX_EQ: {
            x = flag(a === b);
            break matched;
          }
          case LEX_NE: {
            x = flag(a !== b);
            break matched;
          }
          case ANDAND: {
            x = flag(a !== 0n && b !== 0n);
            break matched;
          }
          default: {
            x = flag(a !== 0n || b !== 0n);
            break matched;
          }
        }
        unreachable();
      }
      return err(tu, "division by zero in #if");
    }
    l = x;
  }
}
