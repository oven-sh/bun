"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, u64 } from "dough";
import { locationLocate } from "../../ahead.ts";
import type { Report } from "../context.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { tokenLen } from "../tokens/index.ts";
import type { TsNode } from "../types/node.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { KNOWN_TEXTS, type SemaAtom } from "../../sema/atom.ts";
import { Location, RowKind } from "../../sema/check/services/vocabulary.ts";

export function optionNameNameEq(self: Name | null, other: Name | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : self.eq2(other);
}

export function optionNameNameHash(self: Name | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) self.hash2(other);
}

/**
 * The text of an identifier, a property name or a string. It's interned, so comparing two names from the same file is
 * an integer comparison.
 */
export class Name implements Value {
  constructor(
    readonly file: File,
    readonly atom: SemaAtom,
  ) {}

  eq(other: Name): boolean {
    return this.eq2(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  static new(file: File, atom: SemaAtom): Name {
    return new Name(file, atom);
  }

  /** Escapes are resolved: `\u0061` is `a`. */
  bytes(): Bytes {
    const text = this.file.texts.inSource(this.atom);
    if (text !== null) return text;
    return this.bytesSlow();
  }

  /** The slow path: the name doesn't appear verbatim in the source, or the atoms aren't the file's own. */
  bytesSlow(): Bytes {
    "use noinline";
    const at = this.atom;
    if (at < KNOWN_TEXTS.length) {
      const known = KNOWN_TEXTS[at];
      return known;
    }
    return this.file.atoms.bytes(this.atom);
  }

  /** The length of `Name.bytes`. */
  len(): usize {
    "use inline";
    const spanOf = this.file.texts.spanOf(this.atom);
    if (spanOf !== null) {
      const len = spanOf[1];
      return len;
    }
    return this.bytesSlow().length;
  }

  is(text: string): boolean {
    return this.has(bytesNear(text));
  }

  /** True if it's one of `texts`. */
  isAny(texts: Lasting<string[]>): boolean {
    "use inline";
    if (this.file.texts.spanOf(this.atom) !== null) return texts.some(x => this.has(bytesNear(x)));
    return this.isAnySlow(texts);
  }

  isAnySlow(texts: Lasting<string[]>): boolean {
    "use noinline";
    const bytes = this.bytesSlow();
    return texts.some(x => isText(bytes, x));
  }

  has(text: Bytes): boolean {
    const texts = this.file.texts;
    const spanOf = texts.spanOf(this.atom);
    let mayHave: boolean;
    if (spanOf !== null && spanOf[1] !== text.length) {
      mayHave = false;
    } else if (spanOf !== null) {
      const start = spanOf[0];
      if (start < texts.source.length && text.length > 0) {
        const first = texts.source[start];
        const wanted = text[0];
        mayHave = first === wanted;
      } else {
        mayHave = true;
      }
    } else {
      mayHave = true;
    }
    return mayHave && this.hasAll(text);
  }

  hasAll(text: Bytes): boolean {
    "use noinline";
    return isSame(this.bytes(), text);
  }

  eq2(other: Name): boolean {
    return this.atom === other.atom;
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeU32(this.atom);
  }

  eqString(other: string): boolean {
    return this.has(bytesNear(other));
  }

  eq3(other: Bytes): boolean {
    return this.has(other);
  }

  eq4(other: Bytes): boolean {
    return this.has(other);
  }

  fmt(f: Formatter): true | null {
    "use inline";
    f.pad(asUtf8(this.bytes()));
    return true;
  }

  putInto(report: Pinned<Report>, name: string): void {
    report.pushBorrowed(name, this.bytes());
  }

  intoText(): Cow<Bytes, Pinned<Buf>> {
    return { kind: CowKind.Borrowed, value: this.bytes() };
  }
}

/**
 * A name at a position in the source: the `b` of `a.b`, the `f` of `function f() {}`, a label.
 *
 * An identifier expression is an `Expr` and a binding identifier is a `Pat`. This is for
 * names that are neither.
 */
export class Ident implements Value {
  constructor(
    readonly name: Name,
    readonly start: u32,
  ) {}

  equals(ident: Ident): boolean {
    return this.name.eq2(ident.name) && this.start === ident.start;
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from({ kind: RowKind.NameAt, value: this.start }), file);
  }

  static new(file: File, atom: SemaAtom, start: u32): Ident {
    return new Ident(Name.new(file, atom), start);
  }

  bytes(): Bytes {
    return this.name.bytes();
  }

  /** True if it's written as a string: `import { "a b" as c }`, `declare module "m"`. */
  isString(): boolean {
    "use inline";
    const at = this.start;
    if (at < this.name.file.hir.text.length && (this.name.file.hir.text[at] === 34 || this.name.file.hir.text[at] === 39)) return true;
    return false;
  }

  span(): Span {
    "use inline";
    const len = this.lenIfPlain() ?? this.sourceLen() >>> 0;
    return Span.new(this.start, (this.start + len) >>> 0);
  }

  /**
   * The name's length, if a cheap check shows the source here matches the name byte for byte: it's at most 16 bytes
   * long, or this is its first occurrence in the file.
   */
  lenIfPlain(): u32 | null {
    const texts = this.name.file.texts;
    const spanOf = texts.spanOf(this.name.atom);
    if (spanOf === null) return null;
    const [first, len] = spanOf;
    const f = (at: u32): Bytes | null => {
      const to = at + 16;
      if (!(at <= to && to <= texts.source.length)) return null;
      const chunk = cut(texts.source, at, to);
      return chunk.length === 16 ? chunk : null;
    };
    const here = f(this.start);
    if (here === null) return null;
    if (first !== this.start) {
      const x = Wide.load(here, 0);
      const f2 = (at: u32): Bytes | null => {
        const to = at + 16;
        if (!(at <= to && to <= texts.source.length)) return null;
        const chunk = cut(texts.source, at, to);
        return chunk.length === 16 ? chunk : null;
      };
      const f22 = f2(first);
      if (f22 === null) return null;
      const differ = x.xor(Wide.load(f22, 0));
      if (Math.trunc(differ.trailingZeros() / 8) < len) return null;
    }
    return len !== 0 && !(here[0] === 34 || here[0] === 39) ? len : null;
  }

  sourceLen(): usize {
    "use noinline";
    const text = this.name.file.hir.text;
    const name = this.name.bytes();
    const sourceText = this.start <= text.length ? cut(text, this.start) : NOTHING;
    if (name.length !== 0 && !this.isString() && startsWith(sourceText, name)) return name.length;
    // It's written with escapes or in quotes. A quoted name can start with its own value and continue, like
    // `"\""`.
    return tokenLen(sourceText);
  }

  spannedSpan(): Span {
    "use inline";
    return this.span();
  }

  putInto(report: Pinned<Report>, name: string): void {
    report.pushBorrowed(name, this.bytes());
  }
}

export class OfNameName {
  static hashOne(self: Name): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(nameName: Name, other: Name): boolean {
    "use inline";
    return nameName.eq2(other);
  }
}
