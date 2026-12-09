"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import type { Tree } from "./json/parse.ts";
import type { Mdast } from "./markdown/document.ts";
import type { EscapeSet, Flags, ModifierFlags, Reference } from "./regex/ast.ts";
import { Handler } from "./regex/validator.ts";
import { DynAny } from "../model/core/any.ts";

export class LintJsonTreeTreeAsAny extends DynAny {
  constructor(readonly it: Pinned<Tree>) {
    super();
  }
}

export class MdastAsAny extends DynAny {
  constructor(readonly it: Pinned<Mdast>) {
    super();
  }
}

export class ValidatorIgnoreAsHandler extends Handler {
  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {}

  onPatternEnter(a: u32): void {}

  onPatternLeave(a: u32, b: u32): void {}

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {}

  onAlternativeLeave(a: u32, b: u32, c: u32): void {}

  onGroupEnter(a: u32): void {}

  onGroupLeave(a: u32, b: u32): void {}

  onModifiersEnter(a: u32): void {}

  onModifiersLeave(a: u32, b: u32): void {}

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {}

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {}

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {}

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {}

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {}

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {}

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {}

  onAnyCharacterSet(a: u32, b: u32): void {}

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {}

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {}

  onCharacter(a: u32, b: u32, c: u32): void {}

  onBackreference(a: u32, b: u32, c: Reference): void {}

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {}

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {}

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {}

  onClassIntersection(a: u32, b: u32): void {}

  onClassSubtraction(a: u32, b: u32): void {}

  onClassStringDisjunctionEnter(a: u32): void {}

  onClassStringDisjunctionLeave(a: u32, b: u32): void {}

  onStringAlternativeEnter(a: u32, b: u32): void {}

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {}
}
