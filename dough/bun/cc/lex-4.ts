// Made by tools/from-rust/cc.sh.
import { bitOf, ch, clz64, ctz64, int, u64, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { bytesOf, isAsciiDigit, isAsciiHexDigit } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { classifyC } from "../rust/buf.ts";
import {
  ADDEQ,
  AMP,
  ANDAND,
  ANDEQ,
  ARROW,
  ASSIGN,
  BAR,
  BYTES_OF_BATCH,
  CARET,
  CHR,
  COLON,
  C_DIGIT,
  C_DOLLAR,
  C_ID,
  C_NL,
  C_NUL,
  C_PFX,
  C_SINGLE,
  C_SPACE,
  DEC,
  DIVEQ,
  DONE,
  DOT,
} from "./constants.ts";
import {
  ELLIPSIS,
  ENOUGH,
  EOL,
  GE,
  HASH,
  HASHHASH,
  IDENT,
  INC,
  IS_DIGRAPH,
  KW0,
  LE,
  LEX_EQ,
  LEX_GT,
  LEX_LT,
  LEX_NE,
  LEX_NOT,
  LEX_SHL,
  LEX_SHR,
} from "./constants-2.ts";
import {
  MINUS,
  MODEQ,
  MULEQ,
  NUM,
  OREQ,
  OROR,
  OTHER,
  PERCENT,
  PLUS,
  SEEN,
  SHLEQ,
  SHREQ,
  SLASH,
  SMALL,
  SPACE,
  STAR,
  STOP,
  STR,
  SUBEQ,
} from "./constants-3.ts";
import { TOK_END, XOREQ } from "./constants-4.ts";
import { Found } from "./records-3.ts";
import { LexBlock } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { CLASS } from "./tables.ts";
import { SPELL } from "./tables-2.ts";
import { SINGLE } from "./tables-3.ts";
import {
  firstBytes,
  identSetKind,
  isId,
  newTok,
  skipBlockComment,
  skipLineComment,
  skipQuoted,
  tokAux,
  tokHas,
  tokK,
  tokV,
  tokWithAux,
} from "./lex.ts";
import {
  digraphAt,
  identifierAt,
  internShort,
  lengthAt,
  lexBlockKnownTokens,
  lexBlockPlace,
  lexLongIdent,
  moreThanIdentifier,
  name,
  numEnd,
  startsLine,
} from "./lex-2.ts";
import { parseInt } from "./pp-5.ts";

/** The next token of the text. In a directive the end of the line is a token. */
export function lexTrue(tu: Tu): u64 {
  "use inline";
  const s = tu.g.text.bytes();
  let p: usize = tu.p;
  let fl: u8 = 0;
  let t: u64;
  outer: for (;;) {
    const x = s.subarray(p, p + 3);
    const c = x[0];
    const d = x[1];
    const e = x[2];
    const x2 = CLASS[c];
    matched: {
      switch (x2) {
        case C_ID: {
          t = identifierAt(tu, p, fl);
          break outer;
        }
        case C_SINGLE: {
          tu.p = p + 1;
          t = newTok(SINGLE[c], fl, 0);
          break outer;
        }
        case C_SPACE: {
          fl |= SPACE;
          p++;
          break matched;
        }
        case C_NL: {
          tu.p = p;
          t = newTok(EOL, fl, 0);
          break outer;
        }
        case C_DIGIT: {
          tu.p = numEnd(s, p + 1);
          t = newTok(NUM, fl, p >>> 0);
          break outer;
        }
        case C_PFX: {
          const q = c === ch("u") && d === ch("8") ? p + 2 : p + 1;
          if (s[q] === ch('"') || s[q] === ch("'")) {
            tu.p = skipQuoted(s, q + 1, s[q]);
            t = newTok(s[q] === ch('"') ? STR : CHR, fl, p >>> 0);
            break outer;
          }
          t = identifierAt(tu, p, fl);
          break outer;
        }
        case C_DOLLAR: {
          if (!tu.asm.isFileOfAssembly) {
            t = identifierAt(tu, p, fl);
            break outer;
          }
          break;
        }
        case C_NUL: {
          tu.p = p;
          t = newTok(EOL, fl, 0);
          break outer;
        }
      }
      let k: u8;
      let n: usize;
      matched2: {
        switch (c) {
          case ch("="): {
            if (d === ch("=")) {
              k = LEX_EQ;
              n = 2;
            } else {
              k = ASSIGN;
              n = 1;
            }
            break matched2;
          }
          case ch("-"): {
            switch (d) {
              case ch(">"): {
                k = ARROW;
                n = 2;
                break;
              }
              case ch("-"): {
                k = DEC;
                n = 2;
                break;
              }
              case ch("="): {
                k = SUBEQ;
                n = 2;
                break;
              }
              default: {
                k = MINUS;
                n = 1;
              }
            }
            break matched2;
          }
          case ch("*"): {
            if (d === ch("=")) {
              k = MULEQ;
              n = 2;
            } else {
              k = STAR;
              n = 1;
            }
            break matched2;
          }
          case ch("/"): {
            switch (d) {
              case ch("*"): {
                p = skipBlockComment(s, p + 2);
                fl |= SPACE;
                continue;
              }
              case ch("/"): {
                p = skipLineComment(s, p);
                fl |= SPACE;
                continue;
              }
              case ch("="): {
                k = DIVEQ;
                n = 2;
                break;
              }
              default: {
                k = SLASH;
                n = 1;
              }
            }
            break matched2;
          }
          case ch("&"): {
            if (d === ch("&")) {
              k = ANDAND;
              n = 2;
            } else if (d === ch("=")) {
              k = ANDEQ;
              n = 2;
            } else {
              k = AMP;
              n = 1;
            }
            break matched2;
          }
          case ch("|"): {
            if (d === ch("|")) {
              k = OROR;
              n = 2;
            } else if (d === ch("=")) {
              k = OREQ;
              n = 2;
            } else {
              k = BAR;
              n = 1;
            }
            break matched2;
          }
          case ch("+"): {
            if (d === ch("+")) {
              k = INC;
              n = 2;
            } else if (d === ch("=")) {
              k = ADDEQ;
              n = 2;
            } else {
              k = PLUS;
              n = 1;
            }
            break matched2;
          }
          case ch("!"): {
            if (d === ch("=")) {
              k = LEX_NE;
              n = 2;
            } else {
              k = LEX_NOT;
              n = 1;
            }
            break matched2;
          }
          case ch(":"): {
            if (d === ch(">")) {
              t = digraphAt(tu, p, fl);
              break outer;
            }
            k = COLON;
            n = 1;
            break matched2;
          }
          case ch("<"): {
            switch (d) {
              case ch(":"):
              case ch("%"): {
                t = digraphAt(tu, p, fl);
                break outer;
              }
              case ch("="): {
                k = LE;
                n = 2;
                break;
              }
              case ch("<"): {
                if (e === ch("=")) {
                  k = SHLEQ;
                  n = 3;
                } else {
                  k = LEX_SHL;
                  n = 2;
                }
                break;
              }
              default: {
                k = LEX_LT;
                n = 1;
              }
            }
            break matched2;
          }
          case ch(">"): {
            if (d === ch("=")) {
              k = GE;
              n = 2;
            } else if (d === ch(">")) {
              if (e === ch("=")) {
                k = SHREQ;
                n = 3;
              } else {
                k = LEX_SHR;
                n = 2;
              }
            } else {
              k = LEX_GT;
              n = 1;
            }
            break matched2;
          }
          case ch("."): {
            if (isAsciiDigit(d)) {
              tu.p = numEnd(s, p + 1);
              t = newTok(NUM, fl, p >>> 0);
              break outer;
            }
            if (d === ch(".") && e === ch(".")) {
              k = ELLIPSIS;
              n = 3;
            } else {
              k = DOT;
              n = 1;
            }
            break matched2;
          }
          case ch('"'):
          case ch("'"): {
            tu.p = skipQuoted(s, p + 1, c);
            t = newTok(c === ch('"') ? STR : CHR, fl, p >>> 0);
            break outer;
          }
          case ch("%"): {
            if (d === ch("=")) {
              k = MODEQ;
              n = 2;
            } else {
              if (d === ch(":") || d === ch(">")) {
                t = digraphAt(tu, p, fl);
                break outer;
              }
              k = PERCENT;
              n = 1;
            }
            break matched2;
          }
          case ch("^"): {
            if (d === ch("=")) {
              k = XOREQ;
              n = 2;
            } else {
              k = CARET;
              n = 1;
            }
            break matched2;
          }
          case ch("#"): {
            if (d === ch("#")) {
              k = HASHHASH;
              n = 2;
            } else {
              k = HASH;
              n = 1;
            }
            break matched2;
          }
          case ch("\\"): {
            if ((d | 32) === ch("u") && isAsciiHexDigit(e)) {
              tu.p = p;
              t = moreThanIdentifier(tu, p, newTok(IDENT, fl, 0));
              break outer;
            }
            if (d === 10) {
              p += 2;
              continue;
            }
            break;
          }
        }
        tu.p = p + 1;
        t = newTok(OTHER, fl, p >>> 0);
        break;
      }
      tu.p = p + n;
      t = newTok(k, fl, 0);
      break;
    }
  }
  return tokWithAux(t, p & 0xffff);
}

/** A token that is not where its hash points. Zero bits: it is for `lex`. */
export function misplaced(tu: Tu, q: usize, n: usize): Found {
  "use noinline";
  const c = tu.g.text.room[q];
  if (isAsciiDigit(c)) {
    const end = numEnd(tu.g.text.bytes(), q + 1);
    let value: u64;
    let fl: u32;
    if (end === q + n && n <= 6) {
      const pair: [u64, u32] = parseInt(tu, q >>> 0);
      value = pair[0];
      fl = pair[1];
    } else {
      value = 0n;
      fl = 8;
    }
    if ((fl & 11) !== 0) return new Found(newTok(NUM, DONE, q >>> 0), end);
    const key = firstBytes(tu.g.text.room.subarray(q, q + 16), n);
    const v = internShort(tu, key);
    identSetKind(tu.idents[v], SMALL);
    tu.idents[v].sym = int(value & 0xffffffffn);
    return new Found(newTok(SMALL, DONE, v), end);
  }
  if (!isId(c)) return new Found(0n, q);
  let v: u32;
  let end: usize;
  if (n < 16) {
    const key = firstBytes(tu.g.text.room.subarray(q, q + 16), n);
    v = internShort(tu, key);
    end = q + n;
  } else {
    const pair: [u32, usize] = lexLongIdent(tu, q);
    v = pair[0];
    end = pair[1];
  }
  return new Found(u64(tu.idents[v].token) | wrapU64(u64(v) << 32n), end);
}

/**
 * Makes tokens up to the next directive. False: the next token is for `lex`.
 * Identifiers, keywords, punctuators and small numbers are all found in the same table.
 */
export function refill(tu: Tu): boolean {
  "use noinline";
  let out: u8 = 0;
  let end: usize = tu.p;
  const tooFar = end + Math.min(wrappingSub(tu.endOfBody, end), BYTES_OF_BATCH);
  let glued: usize = end;
  let block: usize = tu.block;
  let goesOn: u64 = tu.blockGoesOn;
  outer: while (out < ENOUGH) {
    const s = tu.g.text.bytes();
    const to = tu.tableMask + 1;
    const from = tu.batch;
    const to2 = from + 256;
    let from2: usize = wrappingSub(end, block);
    if (from2 >= 48) {
      block = end;
      from2 = 0;
      const at = block - 1;
      const x: [u64, u64] = classifyC(s.subarray(at, at + 65));
      const lhs: u64 = x[0];
      const lhs2: u64 = x[1];
      tu.blockSolid = lhs;
      goesOn = lhs2;
    }
    let starts: u64 = tu.blockSolid & (wrapU64(~goesOn) | wrapU64(1n << u64(from2))) & wrapU64((SEEN >> u64(from2)) << u64(from2));
    for (;;) {
      const here = new LexBlock(
        s.subarray(block, block + 80),
        block,
        goesOn,
        wrapU64((wrapU64(wrapU64(~tu.blockSolid) << 1n) | wrapU64(u64(bitOf(glued !== block + from2)) << u64(from2))) << 8n),
      );
      const lent = new Ref<u8>(out);
      const result = lexBlockKnownTokens(here, starts, tu.idents, 0, to, tu.toks, from, to2, lent);
      out = lent.value;
      if (result !== starts) {
        const last = 63 - clz64(result ^ starts);
        end = block + last + lengthAt(last, goesOn);
        glued = end;
        if (tokHas(tu.toks[from + (out - 1)], STOP)) break outer;
      }
      starts = result;
      if (starts === 0n) {
        if (out >= ENOUGH || block > tooFar) break outer;
        block = Math.max(block + 48, end);
        from2 = 0;
        const at = block - 1;
        const x: [u64, u64] = classifyC(s.subarray(at, at + 65));
        const lhs: u64 = x[0];
        const lhs2: u64 = x[1];
        tu.blockSolid = lhs;
        goesOn = lhs2;
        starts = tu.blockSolid & (wrapU64(~goesOn) | 1n) & SEEN;
        continue;
      }
      const i = ctz64(starts);
      const q = block + i;
      const n = lengthAt(i, goesOn);
      const at: u64 = lexBlockPlace(here, i);
      const c = here.bytes[i];
      const d = here.bytes[i + 1];
      if (c === ch("/") && d === ch("*")) {
        const e = skipBlockComment(s, q + 2);
        if (e > tooFar || (s[e] !== 10 && startsLine(s, q, 0))) break outer;
        end = e;
        continue outer;
      }
      if (c === ch(".") && d !== ch(".") && !isAsciiDigit(d) && !(out !== 0 && glued === q && tokK(tu.toks[from + (out - 1)]) === SMALL)) {
        tu.toks[from + out] = newTok(DOT, DONE, 0) | at;
        out++;
        end = q + 1;
        glued = end;
        from2 = i + 1;
        starts &= starts - 1n;
        continue;
      }
      if (c === ch("/") && d === ch("/")) {
        const e = skipLineComment(s, q);
        if (e > tooFar) break outer;
        end = e;
        continue outer;
      }
      if ((c === ch('"') || c === ch("'")) && !isId(s[q - 1])) {
        const e = skipQuoted(s, q + 1, c);
        if (e > tooFar) break outer;
        const k = c === ch('"') ? STR : CHR;
        tu.toks[from + out] = newTok(k, DONE, q >>> 0) | at;
        out++;
        end = e;
        glued = end;
        continue outer;
      }
      const f = misplaced(tu, q, n);
      if (f.bits === 0n || f.end > tooFar) break outer;
      const at6 = tu.batch + out;
      tu.toks[at6] = f.bits | at;
      out++;
      end = f.end;
      glued = end;
      if (tokHas(f.bits, STOP)) break outer;
      continue outer;
    }
  }
  const s = tu.g.text.bytes();
  const x2 = s[end];
  let x: boolean;
  switch (x2) {
    case 34:
    case 39:
    case 46:
    case 92:
    case 37: {
      x = true;
      break;
    }
    default: {
      x = false;
    }
  }
  if (x && out !== 0 && glued === end && (isId(s[end - 1]) || s[end - 1] === ch("<"))) {
    out--;
    end -= wrappingSub(end, tokAux(tu.toks[tu.batch + out])) & 0xffff;
    end -= bitOf(s[end - 1] <= ch(" "));
  }
  tu.block = block;
  tu.blockGoesOn = goesOn;
  tu.p = end;
  tu.cp = tu.batch;
  tu.ce = tu.batch + out;
  const at = tu.ce;
  tu.toks[at] = TOK_END;
  return out !== 0;
}

/** Where a token that has just been read from the text lies. */
export function placeOf(tu: Tu, t: u64): usize {
  "use inline";
  return Math.max(tu.p - (wrappingSub(tu.p, tokAux(t)) & 0xffff), 0);
}

export function lexD(tu: Tu): u64 {
  "use noinline";
  return lexTrue(tu);
}

export function spell(tu: Tu, t: u64): Bytes {
  const p = tokV(t);
  const s = tu.g.text.bytes();
  const k = tokK(t);
  {
    switch (k) {
      case NUM: {
        return s.subarray(p, numEnd(s, p + 1));
      }
      case STR:
      case CHR: {
        let q: usize = p;
        while (s[q] !== ch('"') && s[q] !== ch("'")) {
          q++;
        }
        return s.subarray(p, skipQuoted(s, q + 1, s[q]));
      }
      case OTHER: {
        return s.subarray(p, p + 1);
      }
    }
    if (k === IDENT || k >= KW0 || k === SMALL) return name(tu, tokV(t));
    switch (k) {
      case 18:
      case 19:
      case 20:
      case 21:
      case HASH:
      case HASHHASH: {
        if ((tokV(t) & IS_DIGRAPH) !== 0) return s.subarray(p - IS_DIGRAPH, p - IS_DIGRAPH + 2 * SPELL[k].length);
        break;
      }
    }
    return bytesOf(SPELL[k]);
  }
}
