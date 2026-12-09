"use on demand";
import { ch } from "dough";
import { Cursor, NOTHING, Vec8, isAllAscii } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled, panicked } from "../rust/core.ts";
import { SPECIAL_JS_CHAR, StringEncoding } from "./lexer.ts";

export class InputChar implements Value {
  constructor(
    readonly char: u32,
    readonly escaped: boolean,
  ) {}
}

class SrcAscii implements Value {
  constructor(
    readonly bytes: Bytes,
    public i: usize,
  ) {}

  static init(bytes: Bytes): SrcAscii {
    return new SrcAscii(bytes, 0);
  }

  index(): SrcAsciiIndexValue | null {
    if (this.i >= this.bytes.length) return null;
    return this.bytes[this.i] & 0x7f;
  }

  indexNext(): SrcAsciiIndexValue | null {
    if (this.i + 1 >= this.bytes.length) return null;
    return this.bytes[this.i + 1] & 0x7f;
  }

  eat(escaped: boolean): void {
    this.i += 1 + (escaped ? 1 : 0);
  }

  copy(): SrcAscii {
    return new SrcAscii(this.bytes, this.i);
  }
}

type SrcAsciiIndexValue = u8;

function srcAsciiIndexValueChar(srcAsciiIndexValue: SrcAsciiIndexValue): u8 {
  return srcAsciiIndexValue & 0x7f;
}

class SrcUnicode implements Value {
  constructor(
    readonly bytes: Bytes,
    public cursor: Cursor,
    public nextCursor: Cursor,
  ) {}

  static advance(bytes: Bytes, cursor: Cursor): void {
    const iter = bytes;
    if (!cursor.advance(iter)) {
      // This will make `i > sourceBytes.len` so the condition in `index` will fail
      cursor.i = bytes.length + 1;
      cursor.width = 1;
      cursor.c = -1;
      return;
    }
  }

  static init(bytes: Bytes): SrcUnicode {
    const cursor = new Cursor();
    SrcUnicode.advance(bytes, cursor);
    const nextCursor = cursor.copy();
    SrcUnicode.advance(bytes, nextCursor);
    return new SrcUnicode(bytes, cursor, nextCursor);
  }

  index(): SrcUnicodeIndexValue | null {
    if (this.cursor.width + this.cursor.i > this.bytes.length) return null;
    return new SrcUnicodeIndexValue(this.cursor.c >>> 0);
  }

  indexNext(): SrcUnicodeIndexValue | null {
    if (this.nextCursor.width + this.nextCursor.i > this.bytes.length) return null;
    return new SrcUnicodeIndexValue(this.nextCursor.c >>> 0);
  }

  eat(escaped: boolean): void {
    if (escaped) {
      // eat two codepoints
      SrcUnicode.advance(this.bytes, this.nextCursor);
      this.cursor = this.nextCursor.copy();
      SrcUnicode.advance(this.bytes, this.nextCursor);
      return;
    }
    // eat one codepoint
    this.cursor = this.nextCursor.copy();
    SrcUnicode.advance(this.bytes, this.nextCursor);
  }

  copy(): SrcUnicode {
    return new SrcUnicode(this.bytes, this.cursor.copy(), this.nextCursor.copy());
  }
}

class SrcUnicodeIndexValue implements Value {
  constructor(readonly char: u32) {}
}

export const enum CharState {
  Normal,
  Single,
  Double,
}

export const enum SrcKind {
  Ascii,
  Unicode,
}
export type Src =
  { readonly kind: SrcKind.Ascii; readonly value: SrcAscii } | { readonly kind: SrcKind.Unicode; readonly value: SrcUnicode };

function copySrc(x: Src): Src {
  switch (x.kind) {
    case SrcKind.Ascii:
      return { kind: SrcKind.Ascii, value: x.value.copy() };
    case SrcKind.Unicode:
      return { kind: SrcKind.Unicode, value: x.value.copy() };
  }
}

export function srcSetAsciiI(src: Src, newIdx: usize): void {
  if (src.kind === SrcKind.Ascii) {
    const a = src.value;
    a.i = newIdx;
    return;
  }
}

export function srcSetUnicodeCursor(src: Src, newIdx: usize): void {
  if (src.kind === SrcKind.Unicode) {
    const u = src.value;
    u.cursor = new Cursor(newIdx, 0, 0);
    SrcUnicode.advance(u.bytes, u.cursor);
    u.nextCursor = u.cursor.copy();
    SrcUnicode.advance(u.bytes, u.nextCursor);
    return;
  }
}

export class ShellCharIter implements Value {
  constructor(
    readonly src: Src,
    public state: CharState,
    public prev: InputChar | null,
    public current: InputChar | null,
  ) {}

  static isWhitespace(char: InputChar): boolean {
    const c = char.char;
    if (c === ch("\t") || c === ch("\r") || c === ch("\n") || c === ch(" ")) return true;
    return false;
  }

  static init<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, bytes: Bytes): ShellCharIter {
    const src: Src =
      encoding === StringEncoding.Ascii
        ? { kind: SrcKind.Ascii, value: SrcAscii.init(bytes) }
        : { kind: SrcKind.Unicode, value: SrcUnicode.init(bytes) };
    return new ShellCharIter(src, CharState.Normal, null, null);
  }

  srcBytes(): Bytes {
    const src = this.src;
    return src.kind === SrcKind.Ascii ? src.value.bytes : src.value.bytes;
  }

  srcBytesAtCursor(): Bytes {
    let it: Bytes;
    const bytes = this.srcBytes();
    const src = this.src;
    if (src.kind === SrcKind.Ascii) {
      const a = src.value;
      if (a.i >= bytes.length) return NOTHING;
      it = bytes.subarray(a.i);
    } else {
      const u = src.value;
      if (u.cursor.i >= bytes.length) return NOTHING;
      it = bytes.subarray(u.cursor.i);
    }
    return it;
  }

  cursorPos(): usize {
    const src = this.src;
    if (src.kind === SrcKind.Ascii) {
      const a = src.value;
      return a.i;
    }
    const u = src.value;
    return u.cursor.i;
  }

  eat(): InputChar | null {
    const result = this.readChar();
    if (result !== null) {
      this.prev = this.current;
      this.current = result;
      const src = this.src;
      if (src.kind === SrcKind.Ascii) {
        const a = src.value;
        a.eat(result.escaped);
      } else {
        const u = src.value;
        u.eat(result.escaped);
      }
      return result;
    }
    return null;
  }

  peek(): InputChar | null {
    return this.readChar();
  }

  readChar(): InputChar | null {
    let char: u32;
    const src = this.src;
    if (src.kind === SrcKind.Ascii) {
      const a = src.value;
      const found = a.index();
      if (found === null) return null;
      char = srcAsciiIndexValueChar(found);
    } else {
      const u = src.value;
      const found = u.index();
      if (found === null) return null;
      char = found.char;
    }
    if (char !== ch("\\") || this.state === CharState.Single) return new InputChar(char, false);
    // Handle backslash
    if (this.state === CharState.Normal) {
      let peeked: u32 | null;
      const src2 = this.src;
      if (src2.kind === SrcKind.Ascii) {
        const a2 = src2.value;
        const it2 = a2.indexNext();
        peeked = it2 !== null ? srcAsciiIndexValueChar(it2) : null;
      } else {
        const u = src2.value;
        const it2 = u.indexNext();
        peeked = it2 !== null ? it2.char : null;
      }
      if (peeked === null) return null;
      char = peeked;
    } else if (this.state === CharState.Double) {
      let peeked: u32 | null;
      const src2 = this.src;
      if (src2.kind === SrcKind.Ascii) {
        const a2 = src2.value;
        const it2 = a2.indexNext();
        peeked = it2 !== null ? srcAsciiIndexValueChar(it2) : null;
      } else {
        const u = src2.value;
        const it2 = u.indexNext();
        peeked = it2 !== null ? it2.char : null;
      }
      if (peeked === null) return null;
      if (
        peeked === ch("$") ||
        peeked === ch("`") ||
        peeked === ch('"') ||
        peeked === ch("\\") ||
        peeked === ch("\n") ||
        peeked === ch("#")
      ) {
        char = peeked;
      } else {
        return new InputChar(char, false);
      }
    } else {
      panicked();
    }
    return new InputChar(char, true);
  }

  copy(): ShellCharIter {
    return new ShellCharIter(copySrc(this.src), this.state, this.prev, this.current);
  }
}

/**
 * Only these characters allowed:
 * - a-zA-Z
 * - _
 * - 0-9 (but can't be first char)
 */
export function isValidVarName(varName: Uint8Array): boolean {
  if (isAllAscii(varName)) return isValidVarNameAscii(varName);
  if (varName.length === 0) return false;
  const iter = varName;
  const cursor = new Cursor();
  if (!cursor.advance(iter)) return false;
  // `Cursor.c` is `i32` (`CodePoint`). Widen to `u32` for the
  // ASCII-range matches below; negative sentinel never matches anyway.
  const c = cursor.c >>> 0;
  if (c === ch("=") || (c >= ch("0") && c <= ch("9"))) return false;
  if ((c < ch("a") || c > ch("z")) && (c < ch("A") || c > ch("Z")) && c !== ch("_")) return false;
  while (cursor.advance(iter)) {
    const c2 = cursor.c >>> 0;
    if ((c2 < ch("0") || c2 > ch("9")) && (c2 < ch("a") || c2 > ch("z")) && (c2 < ch("A") || c2 > ch("Z")) && c2 !== ch("_")) return false;
  }
  return true;
}

export function isValidVarNameAscii(varName: Uint8Array): boolean {
  if (varName.length === 0) return false;
  if (varName[0] === ch("=") || (varName[0] >= ch("0") && varName[0] <= ch("9"))) return false;
  if ((varName[0] >= ch("a") && varName[0] <= ch("z")) || (varName[0] >= ch("A") && varName[0] <= ch("Z")) || varName[0] === ch("_")) {
    if (varName.length === 1) return true;
  } else {
    return false;
  }
  for (const c of varName)
    if ((c < ch("0") || c > ch("9")) && (c < ch("a") || c > ch("z")) && (c < ch("A") || c > ch("Z")) && c !== ch("_")) return false;
  return true;
}

export function hasEqSign(str: Uint8Array): u32 | null {
  if (isAllAscii(str)) {
    const found = str.indexOf(ch("="));
    return found >= 0 ? found : null;
  }
  const iter = str;
  const cursor = new Cursor();
  while (cursor.advance(iter)) if (cursor.c >>> 0 === ch("=")) return cursor.i;
  return null;
}

/** Characters that need to be escaped */
const SPECIAL_CHARS: Uint8Array = new Uint8Array([
  ch("~"),
  ch("["),
  ch("]"),
  ch("#"),
  ch(";"),
  ch("\n"),
  ch("\t"),
  ch("\r"),
  ch("*"),
  ch("?"),
  ch("{"),
  ch(","),
  ch("}"),
  ch("`"),
  ch("$"),
  ch("="),
  ch("("),
  ch(")"),
  ch("0"),
  ch("1"),
  ch("2"),
  ch("3"),
  ch("4"),
  ch("5"),
  ch("6"),
  ch("7"),
  ch("8"),
  ch("9"),
  ch("|"),
  ch(">"),
  ch("<"),
  ch("&"),
  ch("'"),
  ch('"'),
  ch(" "),
  ch("\\"),
  SPECIAL_JS_CHAR,
]);

class ByteTable {
  constructor(readonly value: boolean[]) {}

  isSet(idx: usize): boolean {
    return this.value[idx];
  }
}

export const SPECIAL_CHARS_TABLE = ((): ByteTable => {
  const table: boolean[] = filled<boolean>(256, false);
  let i: usize = 0;
  while (i < SPECIAL_CHARS.length) {
    table[SPECIAL_CHARS[i]] = true;
    i++;
  }
  return new ByteTable(table);
})();

/** Characters that need to be backslashed inside double quotes */
/**
 * Escapes an 8-bit byte string into UTF-8 output. `LATIN1` selects how bytes
 * >= 0x80 are interpreted: Latin-1 code units (re-encoded as 2-byte UTF-8) or
 * bytes of an already-UTF-8 string (copied verbatim).
 */
export function escape8bit<ADD_QUOTES extends Exact<boolean>, LATIN1 extends Exact<boolean>>(
  addQuotes: ADD_QUOTES,
  latin1: LATIN1,
  str: Uint8Array,
  outbuf: Vec8,
): void {
  const room = outbuf.spare(str.length * 3 + 2);
  let at = 0;
  if (addQuotes) room[at++] = ch('"');
  for (const c of str) {
    if (c === ch("$") || c === ch("`") || c === ch('"') || c === ch("\\")) room[at++] = ch("\\");
    if (latin1 && c >= 0x80) room[at++] = 0xc0 | (c >> 6);
    room[at++] = latin1 && c >= 0x80 ? 0x80 | (c & 0x3f) : c;
    if (c !== SPECIAL_JS_CHAR) continue;
    room[at++] = ch('"');
    room[at++] = ch('"');
  }
  if (addQuotes) room[at++] = ch('"');
  outbuf.commit(at);
}
