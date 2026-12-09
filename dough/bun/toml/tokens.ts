import { ch, i64, wrapI64 } from "dough";
import { DateTimeKind } from "../ast/expr.ts";
import { Vec8, isAsciiAlphanumeric, isAsciiDigit } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";

/**
 * Tracks how a table or array came to exist, which decides whether later
 * syntax may extend it. See "Table" and "Array of Tables" in the spec.
 */
export const enum Kind {
  /** `[a]` — explicitly defined by a table header. */
  Header,
  /** Created on the way to a deeper header (`[a.b]` creates `a`). */
  HeaderImplicit,
  /**
   * Created by a dotted key (`a.b = 1` creates `a`); records the block so
   * only dotted keys from the same block may extend it.
   */
  Dotted,
  /** An element of an array of tables. */
  ArrayElem,
  /** `{ ... }` — closed to all later extension. */
  Inline,
  /** `[[a]]` — appendable only by another `[[a]]`. */
  AotArray,
  /** `a = [ ... ]` — a value; never extendable. */
  StaticArray,
}

export class Meta implements Value {
  constructor(
    readonly kind: Kind,
    readonly block: u32,
  ) {}
}

export const enum PErr {
  /** Already logged. */
  Syntax,
  Oom,
  StackOverflow,
}

/**
 * A decoded key segment: the key text (borrowed from the source or built in
 * the bump arena when escapes were involved) plus its source position.
 */
export class KeySeg implements Value {
  constructor(
    readonly text: Bytes,
    readonly pos: usize,
  ) {}
}

/** What begins a top-level expression. */
export const enum LineStartKind {
  Eof,
  /** `[` (`aot` for `[[`) at `pos`. */
  TableOpen,
  Key,
}
export type LineStart =
  | { readonly kind: LineStartKind.Eof }
  | { readonly kind: LineStartKind.TableOpen; readonly aot: boolean; readonly pos: usize }
  | { readonly kind: LineStartKind.Key; readonly value: KeySeg };

/** What follows a key segment in a `key = value` path. */
export const enum KeyvalSep {
  Dot,
  Equals,
}

/** What follows a key segment inside a `[...]` / `[[...]]` header. */
export const enum HeaderSep {
  Dot,
  Close,
}

/** What begins an entry inside an inline table. */
export const enum InlineKeyKind {
  Key,
  Close,
  Eof,
}
export type InlineKey =
  | { readonly kind: InlineKeyKind.Key; readonly value: KeySeg }
  | { readonly kind: InlineKeyKind.Close }
  | { readonly kind: InlineKeyKind.Eof; readonly pos: usize };

/** What separates or ends list elements (arrays and inline tables). */
export const enum ListSep {
  Comma,
  Close,
}

/** A value token: the payload is fully decoded by the scanner. */
export class ValueToken implements Value {
  constructor(
    readonly pos: usize,
    readonly data: ValueData,
  ) {}
}

export const enum ValueDataKind {
  String,
  Number,
  /** One of the four TOML date/time kinds, as its source text (always ASCII). */
  DateTime,
  Boolean,
  ArrayOpen,
  InlineOpen,
}
export type ValueData =
  | { readonly kind: ValueDataKind.String; readonly text: Bytes; readonly isAscii: boolean }
  | { readonly kind: ValueDataKind.Number; readonly value: number }
  | { readonly kind: ValueDataKind.DateTime; readonly text: Bytes; readonly sort: DateTimeKind }
  | { readonly kind: ValueDataKind.Boolean; readonly value: boolean }
  | { readonly kind: ValueDataKind.ArrayOpen }
  | { readonly kind: ValueDataKind.InlineOpen };

/** What occupies an array element position. */
export const enum ArrayItemKind {
  Value,
  Close,
  Eof,
}
export type ArrayItem =
  | { readonly kind: ArrayItemKind.Value; readonly value: ValueToken }
  | { readonly kind: ArrayItemKind.Close }
  | { readonly kind: ArrayItemKind.Eof; readonly pos: usize };

export const MAX_SAFE_INTEGER: i64 = wrapI64(1n << 53n) - 1n;

export const BARE_CR = "Bare carriage return is not allowed; use \\r\\n or \\n";

export const UNDERSCORE_IN_NUMBER = "Underscores in numbers must be surrounded by digits";

/**
 * TOML says excess fractional-second precision "should be truncated, not
 * rounded"; Temporal rejects more than its 9 digits, so drop the rest here.
 */
export function truncateFractionalSeconds(text: Bytes): Bytes {
  const dot = text.indexOf(ch("."));
  if (dot < 0) return text;
  const fracStart = dot + 1;
  let fracEnd: usize = fracStart;
  while (fracEnd < text.length && isAsciiDigit(text[fracEnd])) fracEnd++;
  if (fracEnd - fracStart <= 9) return text;
  const keep = fracStart + 9;
  const out = new Vec8(keep + (text.length - fracEnd));
  out.add(text.subarray(0, keep));
  out.add(text.subarray(fracEnd));
  return out.finish();
}

export function isBareKeyChar(c: u8): boolean {
  return isAsciiAlphanumeric(c) || c === ch("-") || c === ch("_");
}

export function locOf(pos: usize): i32 {
  return pos;
}

export class ThrownPErr {
  constructor(readonly error: PErr) {}
}

export function attemptPErr<T>(run: () => T): T | ThrownPErr {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownPErr) return e;
    throw e;
  }
}
