import { ch } from "dough";
import { Cursor, Vec8, encodeJsonString } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { AtomKind, Group, GroupAtomsKind } from "./braces.ts";
import type { Atom } from "./braces.ts";

/** Encoding of the shell input bytes being expanded. */
export const enum StringEncoding {
  Ascii,
  Wtf8,
}

class SrcAscii implements Value {
  constructor(
    readonly bytes: View<Uint8Array>,
    public i: usize,
  ) {}

  static init(bytes: Bytes): SrcAscii {
    return new SrcAscii(bytes, 0);
  }

  index(): AsciiIndexValue | null {
    const b = this.bytes;
    if (this.i >= b.length) return null;
    return new AsciiIndexValue(b[this.i]);
  }

  indexNext(): AsciiIndexValue | null {
    const b = this.bytes;
    if (this.i + 1 >= b.length) return null;
    return new AsciiIndexValue(b[this.i + 1]);
  }

  eat(escaped: boolean): void {
    this.i += 1 + (escaped ? 1 : 0);
  }

  copy(): SrcAscii {
    return new SrcAscii(this.bytes, this.i);
  }
}

export class InputChar implements Value {
  constructor(
    readonly char: u32,
    readonly escaped: boolean,
  ) {}
}

class AsciiIndexValue implements Value {
  constructor(readonly char: u32) {}
}

class SrcUnicode implements Value {
  constructor(
    readonly iter: View<Uint8Array>,
    public cursor: Cursor,
    readonly nextCursor: Cursor,
  ) {}

  static nextCursor(iter: View<Uint8Array>, cursor: Cursor): void {
    if (!cursor.advance(iter)) {
      // This will make `i > sourceBytes.len` so the condition in `index` will fail
      cursor.i = iter.length + 1;
      cursor.width = 1;
      cursor.c = -1;
      return;
    }
  }

  static init(bytes: Bytes): SrcUnicode {
    const iter = bytes;
    const cursor = new Cursor();
    SrcUnicode.nextCursor(iter, cursor);
    const nextCursor = cursor.copy();
    SrcUnicode.nextCursor(iter, nextCursor);
    return new SrcUnicode(iter, cursor, nextCursor);
  }

  index(): UnicodeIndexValue | null {
    if (this.cursor.width + this.cursor.i > this.iter.length) return null;
    return new UnicodeIndexValue(this.cursor.c >>> 0);
  }

  indexNext(): UnicodeIndexValue | null {
    if (this.nextCursor.width + this.nextCursor.i > this.iter.length) return null;
    return new UnicodeIndexValue(this.nextCursor.c >>> 0);
  }

  eat(escaped: boolean): void {
    if (escaped) {
      // eat two codepoints
      SrcUnicode.nextCursor(this.iter, this.nextCursor);
      this.cursor = this.nextCursor.copy();
      SrcUnicode.nextCursor(this.iter, this.nextCursor);
      return;
    }
    // eat one codepoint
    this.cursor = this.nextCursor.copy();
    SrcUnicode.nextCursor(this.iter, this.nextCursor);
  }
}

class UnicodeIndexValue implements Value {
  constructor(readonly char: u32) {}
}

const enum ShellSrcKind {
  Ascii,
  Unicode,
}
type ShellSrc =
  { readonly kind: ShellSrcKind.Ascii; readonly value: SrcAscii } | { readonly kind: ShellSrcKind.Unicode; readonly value: SrcUnicode };

export class ShellCharIter implements Value {
  constructor(public src: ShellSrc) {}

  static init<E extends Exact<StringEncoding>>(e: E, bytes: Bytes): ShellCharIter {
    const src: ShellSrc =
      e === StringEncoding.Ascii
        ? { kind: ShellSrcKind.Ascii, value: SrcAscii.init(bytes) }
        : { kind: ShellSrcKind.Unicode, value: SrcUnicode.init(bytes) };
    return new ShellCharIter(src);
  }

  eat(): InputChar | null {
    const result = this.readChar();
    if (result !== null) {
      const src = this.src;
      if (src.kind === ShellSrcKind.Ascii) {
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

  readChar(): InputChar | null {
    let ch_: u32;
    const src = this.src;
    if (src.kind === ShellSrcKind.Ascii) {
      const a = src.value;
      const found = a.index();
      if (found === null) return null;
      ch_ = found.char;
    } else {
      const u = src.value;
      const found = u.index();
      if (found === null) return null;
      ch_ = found.char;
    }
    if (ch_ !== ch("\\")) return new InputChar(ch_, false);
    // Handle backslash
    const src2 = this.src;
    if (src2.kind === ShellSrcKind.Ascii) {
      const a2 = src2.value;
      const found = a2.indexNext();
      if (found === null) return null;
      ch_ = found.char;
    } else {
      const u = src2.value;
      const found = u.indexNext();
      if (found === null) return null;
      ch_ = found.char;
    }
    return new InputChar(ch_, true);
  }
}

export type ExpansionVariant = u32;

export function expansionVariantCreate(start: u16, end: u16): ExpansionVariant {
  return (start | ((end << 16) >>> 0)) >>> 0;
}

export function expansionVariantStart(expansionVariant: ExpansionVariant): u16 {
  return expansionVariant & 0xffff;
}

/** must be >= start */
export function expansionVariantEnd(expansionVariant: ExpansionVariant): u16 {
  return (expansionVariant >>> 16) & 0xffff;
}

export class ExpansionVariants implements Value {
  constructor(
    public idx: u16,
    public end: u16,
  ) {}

  static initial(): ExpansionVariants {
    return new ExpansionVariants(0, 0);
  }

  copy(): ExpansionVariants {
    return new ExpansionVariants(this.idx, this.end);
  }
}

export type Token =
  | { readonly kind: TokenTag.Open; readonly value: ExpansionVariants }
  | { readonly kind: TokenTag.Comma }
  | { readonly kind: TokenTag.Text; readonly value: Vec8 }
  | { readonly kind: TokenTag.Close }
  | { readonly kind: TokenTag.Eof };

export const enum TokenTag {
  Open,
  Comma,
  Text,
  Close,
  Eof,
}

export function tokensToJson(tokens: Token[]): Vec8 {
  const out = new Vec8(tokens.length * 16 + 2);
  out.push(ch("["));
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (i > 0) out.push(ch(","));
    switch (t.kind) {
      case TokenTag.Open: {
        const v = t.value;
        out.addUtf8(`{"open":{"idx":${v.idx},"end":${v.end}}}`);
        break;
      }
      case TokenTag.Comma:
        out.addText('"comma"');
        break;
      case TokenTag.Close:
        out.addText('"close"');
        break;
      case TokenTag.Eof:
        out.addText('"eof"');
        break;
      case TokenTag.Text: {
        const txt = t.value;
        out.addText('{"text":');
        encodeJsonString(out, txt.view());
        out.push(ch("}"));
        break;
      }
    }
  }
  out.push(ch("]"));
  return out;
}

export function astToJson(root: Group): Vec8 {
  const out = new Vec8();
  astGroupToJson(root, out);
  return out;
}

function astAtomToJson(atom: Atom, out: Vec8): void {
  if (atom.kind === AtomKind.Text) {
    const txt = atom.value;
    out.addText('{"text":');
    encodeJsonString(out, txt);
    out.push(ch("}"));
    return;
  }
  const exp = atom.value;
  out.addText('{"expansion":{"variants":[');
  for (let i = 0; i < exp.variants.length; i++) {
    const g = exp.variants[i];
    if (i > 0) out.push(ch(","));
    astGroupToJson(g, out);
  }
  out.addText("]}}");
}

function astGroupToJson(group: Group, out: Vec8): void {
  out.addText('{"bubble_up":');
  if (group.bubbleUp !== null) {
    // Optional pointers are encoded as the pointer address.
    out.addUtf8(`${0}`);
  } else {
    out.addText("null");
  }
  out.addText(',"bubble_up_next":');
  if (group.bubbleUpNext !== null) {
    const n = group.bubbleUpNext;
    out.addUtf8(`${n}`);
  } else {
    out.addText("null");
  }
  out.addText(',"atoms":');
  const atoms = group.atoms;
  if (atoms.kind === GroupAtomsKind.Single) {
    const atom = atoms.value;
    out.addText('{"single":');
    astAtomToJson(atom, out);
    out.push(ch("}"));
  } else {
    const atoms2 = atoms.value;
    out.addText('{"many":[');
    for (let i = 0; i < atoms2.length; i++) {
      const a = atoms2[i];
      if (i > 0) out.push(ch(","));
      astAtomToJson(a, out);
    }
    out.addText("]}");
  }
  out.push(ch("}"));
}
