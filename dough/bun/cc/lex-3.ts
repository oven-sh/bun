// Made by tools/from-rust/cc.sh.
import { ch, ctz64, load64, u64 } from "dough";
import { isAsciiDigit, isAsciiHexDigit } from "../rust/bytes.ts";
import {
  ADDEQ,
  AMP,
  ANDAND,
  ANDEQ,
  ARROW,
  ASSIGN,
  BAR,
  BOL,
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
  DOT,
} from "./constants.ts";
import {
  ELLIPSIS,
  EOF,
  GE,
  HASH,
  HASHHASH,
  IDENT,
  INC,
  LE,
  LEX_EQ,
  LEX_GT,
  LEX_LT,
  LEX_NE,
  LEX_NOT,
  LEX_SHL,
  LEX_SHR,
} from "./constants-2.ts";
import { MINUS, MODEQ, MULEQ, NUM, OREQ, OROR, OTHER, PERCENT, PLUS, SHLEQ, SHREQ, SLASH, SPACE, STAR, STR, SUBEQ } from "./constants-3.ts";
import { XOREQ } from "./constants-4.ts";
import { Tu } from "./records-7.ts";
import { CLASS } from "./tables.ts";
import { SINGLE } from "./tables-3.ts";
import { newTok, skipBlockComment, skipLineComment, skipQuoted, tokWithAux } from "./lex.ts";
import { digraphAt, identifierAt, moreThanIdentifier, numEnd } from "./lex-2.ts";

/** The next token of the text. In a directive the end of the line is a token. */
export function lex(tu: Tu): u64 {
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
          fl |= SPACE | BOL;
          const at = p + 1;
          const others: u64 = load64(s, at) ^ 0x2020202020202020n;
          p += 1 + (0 + Math.trunc(ctz64(others) / 8));
          break matched;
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
          t = newTok(EOF, fl, 0);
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
