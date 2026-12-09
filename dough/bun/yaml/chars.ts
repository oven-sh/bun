import { ch } from "dough";
import { isAsciiHexDigit } from "../rust/bytes.ts";

export function isNsDecDigit(c: u8): boolean {
  if (c >= ch("0") && c <= ch("9")) return true;
  return false;
}

function isNsHexDigit(c: u8): boolean {
  return isAsciiHexDigit(c);
}

export function isNsWordChar(c: u8): boolean {
  if ((c >= ch("0") && c <= ch("9")) || (c >= ch("A") && c <= ch("Z")) || (c >= ch("a") && c <= ch("z")) || c === ch("-")) return true;
  return false;
}

export function isNsChar(c: u8): boolean {
  const cw = c;
  if (cw === ch(" ") || cw === ch("\t")) return false;
  if (cw === ch("\n") || cw === ch("\r")) return false;
  if (cw >= ch("!") && cw <= ch("~")) return true;
  if (cw >= 0x80 && cw <= 0xff) return true;
  return false;
}

/** null if false, length if true */
export function isNsTagChar(cs: Uint8Array): u8 | null {
  if (cs.length === 0) return null;
  const c0 = cs[0];
  if (
    c0 === ch("#") ||
    c0 === ch(";") ||
    c0 === ch("/") ||
    c0 === ch("?") ||
    c0 === ch(":") ||
    c0 === ch("@") ||
    c0 === ch("&") ||
    c0 === ch("=") ||
    c0 === ch("+") ||
    c0 === ch("$") ||
    c0 === ch("_") ||
    c0 === ch(".") ||
    c0 === ch("~") ||
    c0 === ch("*") ||
    c0 === ch("'") ||
    c0 === ch("(") ||
    c0 === ch(")")
  )
    return 1;
  if (c0 === ch("!") || c0 === ch(",") || c0 === ch("[") || c0 === ch("]") || c0 === ch("{") || c0 === ch("}")) return null;
  if (c0 === 0x25 && cs.length > 2 && isNsHexDigit(cs[1]) && isNsHexDigit(cs[2])) return 3;
  if (isNsWordChar(cs[0])) return 1;
  return null;
}

export function isBChar(c: u8): boolean {
  const cw = c;
  return cw === 0x0a || cw === 0x0d;
}

export function isSWhite(c: u8): boolean {
  const cw = c;
  return cw === 0x20 || cw === 0x09;
}

function isCFlowIndicator(c: u8): boolean {
  if (c === ch(",") || c === ch("[") || c === ch("]") || c === ch("{") || c === ch("}")) return true;
  return false;
}

export function isNsUriChar(cs: Uint8Array): boolean {
  if (cs.length === 0) return false;
  const c0 = cs[0];
  if (
    c0 === ch("#") ||
    c0 === ch(";") ||
    c0 === ch("/") ||
    c0 === ch("?") ||
    c0 === ch(":") ||
    c0 === ch("@") ||
    c0 === ch("&") ||
    c0 === ch("=") ||
    c0 === ch("+") ||
    c0 === ch("$") ||
    c0 === ch(",") ||
    c0 === ch("_") ||
    c0 === ch(".") ||
    c0 === ch("!") ||
    c0 === ch("~") ||
    c0 === ch("*") ||
    c0 === ch("'") ||
    c0 === ch("(") ||
    c0 === ch(")") ||
    c0 === ch("[") ||
    c0 === ch("]")
  )
    return true;
  if (c0 === 0x25 && cs.length > 2 && isNsHexDigit(cs[1]) && isNsHexDigit(cs[2])) return true;
  return isNsWordChar(cs[0]);
}

export function isNsAnchorChar(c: u8): boolean {
  return isNsChar(c) && !isCFlowIndicator(c);
}
