// Made by tools/from-rust/cc.sh.
import { bitOf, ch, u64 } from "dough";
import { Ref, truncate } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { zeros } from "../rust/buf.ts";
import { anyFrom, appendPart, positionFrom, resizeWith } from "../rust/lists.ts";
import { CHR, DONE } from "./constants.ts";
import { ELLIPSIS, ENDARG, EOF, EOL, HASH, HASHHASH, IDENT, KW0, LEX_COMMA, LEX_PLACE, LP } from "./constants-2.ts";
import {
  MOST_BYTES_OF_TEXT,
  MOST_TOKENS,
  M_BUILTIN,
  M_FN,
  M_UNDEF,
  NOEXP,
  NUM,
  PARAM,
  PASTE,
  RAWARG,
  RP,
  SPACE,
  STR,
  STRINGIZE,
} from "./constants-3.ts";
import { S_VA_OPT, VAOPT } from "./constants-4.ts";
import { Arg, AtKind } from "./records.ts";
import { Tu } from "./records-7.ts";
import { EXPAND_BUILTIN_TABLE } from "./tables.ts";
import {
  identKind,
  identStopBatch,
  lexTextAdd,
  newTok,
  tokAux,
  tokFl,
  tokHas,
  tokK,
  tokPlus,
  tokV,
  tokWithAux,
  tokWithFl,
  tokWithK,
  tokWithV,
} from "./lex.ts";
import { internStr, skipNested } from "./lex-2.ts";
import { lexD, placeOf, spell } from "./lex-4.ts";
import { eatLparen, errAt, macOf, nextX, popCtx, pushCtx, raw, rawX, readTop } from "./pp.ts";
import { expandBuiltin } from "./pp-3.ts";
import { directive } from "./pp-4.ts";
import { arm } from "./expr-4.ts";
import { checkDepth, checkSizes, countExpansion } from "./unit.ts";

/** The body of a macro becomes tokens when the macro is first used. */
export function prepare(tu: Tu, m: u32): void {
  "use noinline";
  const saved = tu.p;
  tu.p = tu.macros[m].src;
  const params: Gc<u32[]> = [];
  let variadic: boolean = false;
  const isFn = tu.macros[m].kind === M_FN;
  if (isFn) {
    lexD(tu);
    for (;;) {
      let t: u64 = lexD(tu);
      if (tokK(t) === RP && params.length === 0) break;
      if (params.length === 0xffff) {
        return errAt(tu, { kind: AtKind.Macro }, "too many macro parameters");
      }
      if (tokK(t) === ELLIPSIS) {
        variadic = true;
        params.push(tu.idVaArgs);
      } else {
        let holds = tokK(t) === IDENT;
        if (holds) {
          const x = tokV(t);
          holds = !params.includes(x);
        }
        if (holds) {
          params.push(tokV(t));
        } else {
          return errAt(tu, { kind: AtKind.Macro }, "bad macro parameter");
        }
      }
      t = lexD(tu);
      if (tokK(t) === ELLIPSIS && !variadic) {
        variadic = true;
        t = lexD(tu);
      }
      if (tokK(t) === RP) break;
      if (tokK(t) !== LEX_COMMA || variadic) {
        return errAt(tu, { kind: AtKind.Macro }, "bad macro parameter");
      }
    }
  }
  const start = tu.macroToks.length;
  let uses: boolean = false;
  let pastes: boolean = false;
  for (;;) {
    let t: u64 = lexD(tu);
    if (tokK(t) === EOL) break;
    const last = tu.macroToks.length - 1;
    const isFirst = !(tu.macroToks.length - start > 0);
    if (tokK(t) === HASHHASH) {
      t = tokWithK(t, PASTE);
      pastes = true;
      if (tu.macroToks.length - start > 0) {
        tu.macroToks[last] = tokPlus(tu.macroToks[last], RAWARG);
      }
    } else if (isFn && tokK(t) === IDENT) {
      const i: usize | null = positionFrom(0, params.length, i => params[i] === tokV(t));
      if (i !== null) {
        t = tokWithAux(tokWithK(t, PARAM), i & 0xffff);
        uses = true;
        if (tu.macroToks.length - start > 0) {
          if (tokK(tu.macroToks[last]) === HASH) {
            tu.macroToks[last] = tokWithAux(tokWithK(tu.macroToks[last], STRINGIZE), i & 0xffff);
            continue;
          }
          if (tokK(tu.macroToks[last]) === PASTE) t = tokPlus(t, RAWARG);
        }
      } else if (variadic && tu.idents[tokV(t)].special === S_VA_OPT) {
        t = tokWithAux(tokWithK(t, VAOPT), 0);
        uses = true;
        if (tu.macroToks.length - start > 0 && tokK(tu.macroToks[last]) === HASH) {
          tu.macroToks[last] = tokWithAux(tokWithK(tu.macroToks[last], VAOPT), STRINGIZE);
          continue;
        }
      }
    }
    if (isFirst) t = tokWithFl(t, tokFl(t) & (~SPACE & 255));
    if (tokK(t) !== IDENT) t = tokPlus(t, DONE);
    tu.macroToks.push(t);
  }
  const all = tu.macroToks.length - start > 0 ? [tu.macroToks[start]] : [];
  const all2 = tu.macroToks.length - start > 0 ? [tu.macroToks[tu.macroToks.length - 1]] : [];
  const all3: Gc<u64[]> = [];
  for (const item of all) {
    all3.push(item);
  }
  for (const item of all2) {
    all3.push(item);
  }
  const all4 = all3;
  if (all4.some(x => tokK(x) === PASTE)) {
    return errAt(tu, { kind: AtKind.Macro }, "this macro starts or ends with ##");
  }
  if (isFn && !tu.asm.isFileOfAssembly && anyFrom(start, tu.macroToks.length, i => tokK(tu.macroToks[i]) === HASH)) {
    return errAt(tu, { kind: AtKind.Macro }, "no parameter follows the # in this macro");
  }
  const d = tu.macros[m];
  d.body = start;
  d.nbody = tu.macroToks.length - start;
  d.nparams = params.length & 0xffff;
  d.variadic = variadic;
  d.usesArgs = uses;
  d.pastes = pastes;
  d.ready = true;
  tu.p = saved;
}

export function expandTok(tu: Tu, t: u64, m: u32): u64 {
  "use noinline";
  const lent = new Ref<u64>(t);
  const result = expand(tu, lent, m);
  t = lent.value;
  if (result) return newTok(255, 0, 0);
  return t;
}

/** True: the macro has been replaced, read on. False: `t` is the next token. */
export function expand(tu: Tu, t: Ref<u64>, m: u32): boolean {
  "use inline";
  const m2 = macOf(tu, m);
  const d = tu.macros[m2].copy();
  if (tu.ctxs.length === 0) tu.macroAt = placeOf(tu, t.value);
  if (d.busy) {
    t.value = tokPlus(t.value, NOEXP);
    return false;
  }
  switch (d.kind) {
    case M_UNDEF: {
      return false;
    }
    case M_BUILTIN: {
      let copy_: u64 = t.value;
      const lent = new Ref<u64>(copy_);
      const result = expandBuiltin(tu, lent);
      copy_ = lent.value;
      t.value = copy_;
      return result;
    }
    case M_FN: {
      if (!eatLparen(tu)) {
        t.value = tokWithAux(t.value, tu.macroAt & 0xffff);
        return false;
      }
      break;
    }
  }
  countExpansion(tu);
  if (!d.ready) prepare(tu, m2);
  const d2 = tu.macros[m2].copy();
  if (d2.kind === M_FN) {
    if (d2.usesArgs) {
      expandFn(tu, m2, tokFl(t.value) & SPACE);
      return true;
    }
    identStopBatch(tu.idents[tokV(t.value)]);
    skipArgs(tu, d2.nparams !== 0);
  }
  const start = tu.toks.length;
  if (d2.pastes) {
    substitute(tu, d2.body, d2.body + d2.nbody, [0, 0], false);
  } else {
    if (d2.nbody === 0) return true;
    if (d2.nbody === 1 && tokK(tu.macroToks[d2.body]) !== IDENT) {
      const only: u64 = tokWithAux(tu.macroToks[d2.body], tokAux(t.value));
      t.value = tokWithFl(only, (tokFl(t.value) & SPACE) | DONE);
      return false;
    }
    appendPart(tu.toks, tu.macroToks, d2.body, d2.body + d2.nbody);
  }
  readTop(tu, start, start, m2);
  tu.macros[m2].busy = true;
  tu.sp = tokFl(t.value) & SPACE;
  return true;
}

/** Assembly is read by the line, like a directive. */
export function goesOnInNextLine(tu: Tu): boolean {
  "use cold";
  const goesOn = tu.asm.isFileOfAssembly && tu.g.text.room[tu.p] === 10;
  tu.p += bitOf(goesOn);
  return goesOn;
}

export function skipArgs(tu: Tu, takesSome: boolean): void {
  let depth: i32 = 1;
  while (tu.ctxs.length !== 0 || tu.inDirective || tu.cp !== tu.ce || !takesSome) {
    if (tu.cp === tu.ce && tu.ctxs.length !== 0) {
      popCtx(tu);
      continue;
    }
    const t: u64 = rawX(tu);
    const k = tokK(t);
    matched: {
      arm: {
        switch (k) {
          case RP: {
            depth--;
            if (depth === 0) {
              if (tu.ctxs.length === 0) tu.macroAt = placeOf(tu, t);
              return;
            }
            break matched;
          }
          case EOL: {
            if (goesOnInNextLine(tu)) break matched;
            break arm;
          }
          case ENDARG:
          case EOF: {
            break arm;
          }
        }
        if (!takesSome) {
          return errAt(tu, { kind: AtKind.Macro }, "too many macro arguments");
        }
        depth += bitOf(k === LP);
        break matched;
      }
      return errAt(tu, { kind: AtKind.Macro }, "unterminated macro call");
    }
  }
  for (;;) {
    const lent = new Ref<i32>(depth);
    const result = skipNested(tu.g.text.bytes(), tu.p, ch("("), ch(")"), lent);
    depth = lent.value;
    tu.p = result;
    if (depth === 0) {
      tu.macroAt = tu.p - 1;
      return;
    }
    if (tu.g.text.room[tu.p] === 0) {
      return errAt(tu, { kind: AtKind.Macro }, "unterminated macro call");
    }
    directive(tu);
  }
}

export function expandFn(tu: Tu, m: u32, space: u8): void {
  checkDepth(tu);
  const d = tu.macros[m].copy();
  const np = d.nparams;
  const args = tu.macroArgs.length;
  const none = new Arg(0, 0, 0, 0, 0);
  resizeWith(tu.macroArgs, args + np, () => none.copy());
  tu.collecting++;
  tu.sp = 0;
  let depth: i32 = 0;
  let i: u32 = 0;
  tu.macroArgs[args].start = tu.toks.length;
  outer: for (;;) {
    let t: u64 = raw(tu);
    const k = tokK(t);
    matched: {
      arm: {
        if ((tokFl(t) & DONE) === 0 && (k === IDENT || k >= KW0)) {
          const kind = identKind(tu.idents[tokV(t)]);
          const mm = tu.idents[tokV(t)].mac;
          if (mm === 0) {
            if (tu.inDirective) {
              tu.toks.push(t);
              continue;
            }
            t = tokWithK(t, kind);
          } else {
            if ((tokFl(t) & NOEXP) === 0) {
              if (tu.macros[macOf(tu, mm)].busy) {
                t = tokPlus(t, NOEXP);
              } else {
                tu.macroArgs[args + i].state = 1;
              }
            }
            tu.toks.push(t);
            continue;
          }
          break matched;
        }
        switch (k) {
          case LP: {
            depth++;
            break matched;
          }
          case RP: {
            if (depth === 0) {
              if (tu.ctxs.length === 0) tu.macroAt = placeOf(tu, t);
              break outer;
            }
            depth--;
            break matched;
          }
          case LEX_COMMA: {
            if (depth === 0 && !(d.variadic && i + 1 === np)) {
              tu.macroArgs[args + i].end = tu.toks.length;
              tu.toks.push(newTok(ENDARG, 0, 0));
              i++;
              if (i >= np) {
                return errAt(tu, { kind: AtKind.Macro }, "too many macro arguments");
              }
              tu.macroArgs[args + i].start = tu.toks.length;
              continue;
            }
            break;
          }
          case EOL: {
            if (goesOnInNextLine(tu)) continue;
            break arm;
          }
          case EOF:
          case ENDARG: {
            break arm;
          }
        }
        break matched;
      }
      return errAt(tu, { kind: AtKind.Macro }, "unterminated macro call");
    }
    tu.toks.push(tokPlus(t, DONE));
  }
  tu.macroArgs[args + i].end = tu.toks.length;
  tu.toks.push(newTok(ENDARG, 0, 0));
  if (i + 1 < np) {
    if (!(d.variadic && i + 2 === np)) {
      return errAt(tu, { kind: AtKind.Macro }, "too few macro arguments");
    }
    tu.macroArgs[args + i + 1].start = tu.toks.length;
    tu.macroArgs[args + i + 1].end = tu.toks.length;
  }
  const mark = tu.xout.length;
  const end = d.body + d.nbody;
  const body = d.body;
  for (let p = body; p < end; p++) {
    const b = tu.macroToks[p];
    if (tokK(b) === PARAM && (tokFl(b) & RAWARG) === 0 && tu.macroArgs[args + tokAux(b)].state === 1) {
      const at = args + tokAux(b);
      const a = tu.macroArgs[at].copy();
      pushCtx(tu, a.start, a.end + 1, 0, 0);
      tu.macroArgs[at].xstart = tu.xout.length;
      for (;;) {
        const t: u64 = nextX(tu);
        if (tokK(t) === ENDARG) break;
        if (tokK(t) === EOF || tokK(t) === EOL) {
          return errAt(tu, { kind: AtKind.Macro }, "unterminated macro call");
        }
        tu.xout.push(t);
      }
      popCtx(tu);
      tu.macroArgs[at].xend = tu.xout.length;
      tu.macroArgs[at].state = 2;
    }
  }
  const start = tu.toks.length;
  substitute(tu, body, end, [args, np], d.variadic);
  truncate(tu.xout, mark);
  tu.collecting--;
  readTop(tu, start, tu.macroArgs[args].start, m);
  truncate(tu.macroArgs, args);
  tu.macros[m].busy = true;
  tu.sp = space;
}

export function substitute(tu: Tu, p: u32, end: u32, given: [u32, u32], variadic: boolean): void {
  "use inline";
  const args = given[0];
  const np = given[1];
  const start = tu.toks.length;
  let paste2: boolean = false;
  let optEnd: u32 = 0xffffffff;
  let toStringize: [u32, u8] | null = null;
  while (p !== end) {
    const b = tu.macroToks[p];
    p++;
    const at = tu.toks.length;
    const x = tokK(b);
    matched: {
      switch (x) {
        case PARAM: {
          const a = tu.macroArgs[args + tokAux(b)].copy();
          const isExpanded = a.state === 2 && !tokHas(b, RAWARG);
          const n = isExpanded ? a.xend - a.xstart : a.end - a.start;
          if (paste2 && variadic && tokAux(b) + 1 === np && tokK(tu.toks[at - 1]) === LEX_COMMA) {
            paste2 = false;
            if (n === 0) {
              tu.toks.pop()!;
              continue;
            }
          }
          if (n === 0) {
            if (tokHas(b, RAWARG) && !paste2) tu.toks.push(newTok(LEX_PLACE, tokFl(b) & SPACE, 0));
            paste2 = false;
            let holds = !(p !== end && tokK(tu.macroToks[p]) === PASTE) && tokHas(b, RAWARG);
            if (holds) {
              const last = tu.toks.length - 1;
              holds = tokK(tu.toks[last]) === LEX_PLACE;
            }
            if (holds) tu.toks.pop()!;
            continue;
          }
          if (at + n > MOST_TOKENS) {
            return errAt(tu, { kind: AtKind.Macro }, "macro expansion is too large");
          }
          if (isExpanded) {
            appendPart(tu.toks, tu.xout, a.xstart, a.xend);
          } else {
            appendPart(tu.toks, tu.toks, a.start, a.end);
          }
          const first = tu.toks[at];
          tu.toks[at] = tokWithFl(first, (tokFl(first) & (~SPACE & 255)) | (tokFl(b) & SPACE));
          break matched;
        }
        case PASTE: {
          paste2 = at !== start;
          continue;
        }
        case STRINGIZE: {
          const a = tu.macroArgs[args + tokAux(b)].copy();
          const t: u64 = stringize(tu, a.start, a.end, tokFl(b) & SPACE);
          tu.toks.push(t);
          break matched;
        }
        case VAOPT: {
          let depth: i32 = 0;
          let q: u32 = p;
          for (;;) {
            if (q === end) {
              return errAt(tu, { kind: AtKind.Macro }, "unterminated __VA_OPT__");
            }
            const k = tokK(tu.macroToks[q]);
            depth += bitOf(k === LP) - bitOf(k === RP);
            if (depth <= 0) break;
            q++;
          }
          const a = tu.macroArgs[args + np - 1].copy();
          const isEmpty = (a.state === 2 && a.xstart === a.xend) || a.start === a.end || q === p + 1;
          if (tokAux(b) === STRINGIZE) {
            toStringize = [at, tokFl(b) & SPACE];
            const next = q;
            p = isEmpty ? q : p + 1;
            optEnd = next;
          } else if (isEmpty) {
            p = q + 1;
            const pastes = p !== end && tokK(tu.macroToks[p]) === PASTE;
            if (pastes && !paste2) {
              tu.toks.push(newTok(LEX_PLACE, tokFl(b) & SPACE, 0));
            } else {
              let holds = paste2 && !pastes;
              if (holds) {
                const last = tu.toks.length - 1;
                holds = tokK(tu.toks[last]) === LEX_PLACE;
              }
              if (holds) tu.toks.pop()!;
            }
            paste2 = false;
          } else {
            p++;
            optEnd = q;
          }
          continue;
        }
        case RP: {
          if (p - 1 === optEnd) {
            const old = toStringize;
            toStringize = null;
            if (old !== null) {
              const from = old[0];
              const fl = old[1];
              const t: u64 = stringize(tu, from, at, fl);
              truncate(tu.toks, from);
              tu.toks.push(t);
            }
            continue;
          }
          break;
        }
      }
      tu.toks.push(b);
    }
    if (paste2) {
      paste2 = false;
      const l = tu.toks[at - 1];
      const r = tu.toks[at];
      const next: u64 = tokK(l) === LEX_PLACE ? tokWithFl(r, (tokFl(r) & (~SPACE & 255)) | tokFl(l)) : paste(tu, l, r);
      const at6 = at - 1;
      tu.toks[at6] = next;
      tu.toks.copyWithin(at, at + 1, tu.toks.length);
      tu.toks.pop()!;
    }
  }
}

export function paste(tu: Tu, l: u64, r: u64): u64 {
  "use noinline";
  checkSizes(tu);
  const both2 = concat(spell(tu, l), spell(tu, r));
  const at = lexTextAdd(tu.g.text, [both2.bytes()]);
  const len = both2.length;
  const old = tu.p;
  tu.p = at;
  const t: u64 = lexD(tu);
  const old2 = tu.p;
  tu.p = old;
  if (tu.g.text.room[old2] !== 0) {
    if (!tu.asm.isFileOfAssembly) {
      return errAt(tu, { kind: AtKind.Macro }, "pasting does not give a token");
    }
    const both3 = Buf.of(tu.g.text.room.subarray(at, at + len));
    return newTok(IDENT, (tokFl(l) & SPACE) | NOEXP, internStr(tu, both3.bytes()));
  }
  return tokWithFl(t, tokFl(l) & SPACE);
}

export function stringize(tu: Tu, start: u32, end: u32, fl: u8): u64 {
  "use noinline";
  checkSizes(tu);
  const s = Buf.of(EXPAND_BUILTIN_TABLE);
  for (let i = start; i < end; i++) {
    const t = tu.toks[i];
    if (tu.g.text.length + s.length > MOST_BYTES_OF_TEXT) {
      return errAt(tu, { kind: AtKind.Macro }, "macro expansion is too large");
    }
    if (tokHas(t, SPACE) && s.length > 1) s.push(ch(" "));
    const all = spell(tu, t);
    for (const c of all) {
      if (c === 10) {
        s.truncate(s.length - 2);
        continue;
      }
      if ((tokK(t) === STR || tokK(t) === CHR) && (c === ch('"') || c === ch("\\"))) s.push(ch("\\"));
      s.push(c);
    }
  }
  s.push(ch('"'));
  return newTok(STR, fl, lexTextAdd(tu.g.text, [s.bytes()]));
}

export function numTok(tu: Tu, n: u32, t: Ref<u64>): boolean {
  const buf: Bytes = zeros(12);
  let i: usize = 12;
  let n2: u32 = n;
  for (;;) {
    i--;
    buf[i] = ch("0") + (n2 % 10);
    n2 = 0 + Math.trunc(n2 / 10);
    if (n2 === 0) break;
  }
  t.value = tokWithV(tokWithK(t.value, NUM), lexTextAdd(tu.g.text, [buf.subarray(i, 12)]));
  return false;
}
