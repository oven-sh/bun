// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, u64, wrapI64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isAsciiDigit, isAsciiHexDigit, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { leadingOnesU8 } from "../rust/integers.ts";
import { CHR } from "./constants.ts";
import { IDENT, KW0, LEX_COMMA, LEX_NOT, LP } from "./constants-2.ts";
import { MINUS, NUM, PLUS, RP } from "./constants-3.ts";
import { S_DEFINED, TILDE } from "./constants-4.ts";
import { PpVal } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { SURROGATES } from "./tables-2.ts";
import { isId, lexTextAdd, newTok, tokK, tokV } from "./lex.ts";
import { name } from "./lex-2.ts";
import { spell } from "./lex-4.ts";
import { optionsCharIsUnsigned } from "./flags.ts";
import { err, isDefined, namesNoCharacter, nextX, rawX } from "./pp.ts";
import { ppCond } from "./pp-4.ts";
import { arm } from "./expr-4.ts";
import { targetCharactersAreUnsigned } from "./target.ts";
import { checkDepth } from "./unit.ts";

export function ppUnary(tu: Tu): PpVal {
  checkDepth(tu);
  const t = tu.ptok;
  if (tokK(t) === IDENT && tu.idents[tokV(t)].special === S_DEFINED) {
    let n: u64 = rawX(tu);
    const paren = tokK(n) === LP;
    if (paren) n = rawX(tu);
    if (tokK(n) !== IDENT && tokK(n) < KW0) return err(tu, "macro name expected");
    const yes = isDefined(tu, tokV(n));
    if (paren && tokK(rawX(tu)) !== RP) return err(tu, "')' expected");
    tu.ptok = nextX(tu);
    return new PpVal(i64(bitOf(yes)), false);
  }
  tu.ptok = nextX(tu);
  const x = tokK(t);
  switch (x) {
    case NUM: {
      const x2: [u64, u32] = parseInt(tu, tokV(t));
      let v: u64 = x2[0];
      let fl: u32 = x2[1];
      if ((fl & 8) !== 0) {
        const at = withoutSeparators(tu, tokV(t));
        const x3: [u64, u32] = parseInt(tu, at);
        const lhs: u64 = x3[0];
        const lhs2 = x3[1];
        v = lhs;
        fl = lhs2;
      }
      if ((fl & 8) !== 0) return err(tu, "integer required");
      return new PpVal(wrapI64(v), (fl & 1) !== 0 || wrapI64(v) < 0n);
    }
    case CHR: {
      const x2: [i64, u8] = parseChar(tu, tokV(t));
      const v: i64 = x2[0];
      const prefix = x2[1];
      const u = prefix === 56 || prefix === 117 || prefix === 85;
      return new PpVal(v, u);
    }
    case IDENT: {
      return new PpVal(i64(bitOf(isText(name(tu, tokV(t)), "true"))), false);
    }
    case LP: {
      let v: PpVal = ppCond(tu);
      while (tokK(tu.ptok) === LEX_COMMA) {
        tu.ptok = nextX(tu);
        v = ppCond(tu);
      }
      if (tokK(tu.ptok) !== RP) return err(tu, "bad #if");
      tu.ptok = nextX(tu);
      return v;
    }
    case PLUS: {
      return ppUnary(tu);
    }
    case MINUS: {
      const v = ppUnary(tu);
      return new PpVal(wrapI64(0n - v.v), v.u);
    }
    case TILDE: {
      const v = ppUnary(tu);
      return new PpVal(~v.v, v.u);
    }
    case LEX_NOT: {
      return new PpVal(i64(bitOf(ppUnary(tu).v === 0n)), false);
    }
    default: {
      return err(tu, "bad #if");
    }
  }
}

/** The place of the same number. */
export function withoutSeparators(tu: Tu, at: u32): u32 {
  "use cold";
  const text = Buf.of(spell(tu, newTok(NUM, 0, at)));
  text.retain((given: u8): boolean => given !== ch("'"));
  return lexTextAdd(tu.g.text, [text.bytes()]);
}

/** Value and flags: 1 unsigned, 2 long, 4 decimal, 8 not an integer. */
export function parseInt(tu: Tu, at: u32): [u64, u32] {
  const s = tu.g.text.bytes();
  let p: usize = at;
  let v: u64 = 0n;
  let fl: u32 = 0;
  if (s[p] !== ch("0")) {
    fl = 4;
    while (isAsciiDigit(s[p])) {
      v = wrapU64(wrapU64(v * 10n) + u64(s[p] - ch("0")));
      p++;
    }
  } else if ((s[p + 1] | 32) === ch("x")) {
    p += 2;
    while (isAsciiHexDigit(s[p])) {
      v = wrapU64(v << 4n) | u64((s[p] & 15) + 9 * (s[p] >> 6));
      p++;
    }
    if (p === at + 2) {
      return [0n, 8];
    }
  } else {
    let holds = (s[p + 1] | 32) === ch("b");
    if (holds) {
      const x2 = s[p + 2];
      holds = x2 === 48 || x2 === 49;
    }
    if (holds) {
      p += 2;
      while (s[p] === ch("0") || s[p] === ch("1")) {
        v = wrapU64(v << 1n) | u64(s[p] - ch("0"));
        p++;
      }
    } else {
      p += bitOf((s[p + 1] | 32) === ch("o") && isAsciiDigit(s[p + 2])) * 2;
      for (;;) {
        const x = s[p];
        if (!(x >= ch("0") && x <= ch("7"))) break;
        v = wrapU64(v << 3n) | u64(s[p] - ch("0"));
        p++;
      }
    }
  }
  for (;;) {
    const c = s[p];
    matched: {
      switch (c) {
        case ch("u"):
        case ch("U"): {
          if ((fl & 1) === 0) {
            fl = (fl | 1) >>> 0;
            break matched;
          }
          break;
        }
        case ch("l"):
        case ch("L"): {
          if ((fl & 2) === 0) {
            fl = (fl | 2) >>> 0;
            break matched;
          }
          if ((fl & 16) === 0 && s[p - 1] === c) {
            fl = (fl | 16) >>> 0;
            break matched;
          }
          break;
        }
        case ch("i"):
        case ch("I"): {
          break;
        }
        case ch("."):
        case ch("e"):
        case ch("E"):
        case ch("p"):
        case ch("P"): {
          return [0n, 8];
        }
      }
      if (isId(c) || (c === ch("'") && isId(s[p + 1]))) return [0n, 8];
      return [v, fl];
    }
    p++;
  }
}

/** One character of a literal; `wide` decodes UTF-8. None for a line splice. */
export function unescape(s: Bytes, p: Ref<usize>, wide: boolean, isUcn: Ref<boolean>): u32 | null {
  const c = s[p.value];
  p.value++;
  if (c !== ch("\\")) {
    if (wide && c >= 192) {
      const n = leadingOnesU8(c);
      let v: u32 = c & (127 >> n);
      for (let i = 1; i < n; i++) {
        if ((s[p.value] & 192) !== 128) break;
        v = ((v << 6) | (s[p.value] & 63)) >>> 0;
        p.value++;
      }
      return v;
    }
    return c;
  }
  const c2 = s[p.value];
  p.value += bitOf(c2 !== 0);
  let x: u32;
  matched: {
    arm2: {
      arm: {
        switch (c2) {
          case ch("n"): {
            x = 10;
            break matched;
          }
          case ch("t"): {
            x = 9;
            break matched;
          }
          case ch("r"): {
            x = 13;
            break matched;
          }
          case ch("a"): {
            x = 7;
            break matched;
          }
          case ch("b"): {
            x = 8;
            break matched;
          }
          case ch("f"): {
            x = 12;
            break matched;
          }
          case ch("v"): {
            x = 11;
            break matched;
          }
          case ch("e"):
          case ch("E"): {
            x = 27;
            break matched;
          }
          case 10: {
            return null;
          }
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"): {
            let v: u32 = c2 - ch("0");
            for (let i = 0; i < 2; i++) {
              const x2 = s[p.value];
              if (!(x2 >= ch("0") && x2 <= ch("7"))) break;
              v = ((v << 3) | (s[p.value] - ch("0"))) >>> 0;
              p.value++;
            }
            x = v;
            break matched;
          }
          case ch("o"): {
            if (s[p.value] === ch("{")) break arm;
            break;
          }
          case ch("u"):
          case ch("x"): {
            if (s[p.value] === ch("{")) break arm;
            break arm2;
          }
          case ch("U"): {
            break arm2;
          }
        }
        x = c2;
        break matched;
      }
      const digits: Bytes = s.subarray(p.value + 1);
      let count = 0;
      for (const item of digits) {
        if (!isAsciiHexDigit(item)) break;
        count++;
      }
      const digits2: Bytes = digits.subarray(0, count);
      p.value += digits2.length + 1;
      p.value += bitOf(s[p.value] === ch("}"));
      isUcn.value = c2 === ch("u");
      const shift = c2 === ch("o") ? 3 : 4;
      let sum: u32 = 0;
      for (const item of digits2) {
        sum = ((sum << shift) | ((item & 15) + 9 * (item >> 6))) >>> 0;
      }
      x = sum;
      break matched;
    }
    const left = c2 === ch("x") ? 99 : c2 === ch("u") ? 4 : 8;
    let v: u32 = 0;
    let left2: i32 = left;
    while (left2 > 0 && isAsciiHexDigit(s[p.value])) {
      v = ((v << 4) | ((s[p.value] & 15) + 9 * (s[p.value] >> 6))) >>> 0;
      p.value++;
      left2--;
    }
    const isCut = c2 === ch("x") ? left2 === 99 : left2 !== 0;
    isUcn.value = c2 !== ch("x") || isCut;
    if (isCut) {
      x = SURROGATES[0];
    } else {
      x = v;
    }
  }
  return x;
}

/** Value and prefix. */
export function parseChar(tu: Tu, at: u32): [i64, u8] {
  const s = tu.g.text.bytes();
  let p: usize = at;
  const x = s.subarray(p, p + 2);
  let pfx: u8;
  if (x[0] === ch("'")) {
    pfx = 0;
  } else if (isText(x, "u8")) {
    pfx = ch("8");
  } else {
    const c = x[0];
    pfx = c;
  }
  while (s[p] !== ch("'")) {
    p++;
  }
  p++;
  let v: i32 = 0;
  let n: i32 = 0;
  const charIsUnsigned = optionsCharIsUnsigned(tu.g.options);
  const wcharIsUnsigned = targetCharactersAreUnsigned(tu.g.options.target);
  while (s[p] !== ch("'")) {
    if (s[p] === 10 || s[p] === 0) return err(tu, "unterminated character constant");
    let isUcn: boolean = false;
    const lent = new Ref<usize>(p);
    const lent2 = new Ref<boolean>(isUcn);
    const result = unescape(s, lent, pfx !== 0, lent2);
    p = lent.value;
    isUcn = lent2.value;
    if (result !== null) {
      if (isUcn && namesNoCharacter(result)) return err(tu, "bad escape sequence");
      v = pfx !== 0 ? result | 0 : (v << 8) | (result & 255);
      n++;
    }
  }
  if (n === 0) return err(tu, "empty character constant");
  return [
    pfx === 0 && n === 1 && !charIsUnsigned
      ? i64((v << 24) >> 24)
      : pfx === ch("U") || (pfx === ch("L") && wcharIsUnsigned)
        ? i64(v >>> 0)
        : i64(v),
    pfx,
  ];
}
