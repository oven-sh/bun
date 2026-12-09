"use on demand";
import type { Bytes } from "../../rust/bytes.ts";

export const HAS_INDICES: u16 = 1 << 0;
export const GLOBAL: u16 = 1 << 1;
export const IGNORE_CASE: u16 = 1 << 2;
export const MULTILINE: u16 = 1 << 3;
export const DOT_ALL: u16 = 1 << 4;
export const UNICODE: u16 = 1 << 5;
export const UNICODE_SETS: u16 = 1 << 6;
export const STICKY: u16 = 1 << 7;

export const enum Flags {
  None,
  HasIndices,
  Global,
  IgnoreCase = 4,
  Multiline = 8,
  DotAll = 16,
  Unicode = 32,
  UnicodeSets = 64,
  Sticky = 128,
}

/** `JSC.Yarr::offsetNoMatch`: where a group starts that took no part in the match. */
export const NO_MATCH: u32 = 0xffffffff;

/** A string as JavaScriptCore has it. */
export const enum TextKind {
  /** ASCII is Latin-1. */
  Latin1,
  Utf16,
}
export type Text =
  { readonly kind: TextKind.Latin1; readonly value: Bytes } | { readonly kind: TextKind.Utf16; readonly value: Lasting<u16[]> };

/** Why Yarr refuses a pattern. Mirrors `Refusal` in src/jsc/bindings/RegularExpression.cpp. */
export const enum YarrError {
  /** The pattern, a quantifier, the number of groups, or what a match would have to remember. */
  TooLarge,
  /** A `\p{..}` that its data of Unicode does not have. */
  UnknownProperty,
  Syntax,
}

export class ThrownYarrError {
  constructor(readonly error: YarrError) {}
}
