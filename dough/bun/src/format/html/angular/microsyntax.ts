"use on demand";
"use among threads";
import { Buf, charInBytes, textOf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { lenUtf16Char, lenUtf8Char } from "../../../../rust/rare.ts";
import { toLowercaseChar, toUppercaseChar } from "../../../../rust/texts.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import type { Expression } from "./parser.ts";

export function withAliasOfPart(part: Part, value: Pinned<Buf> | null): Part {
  switch (part.kind) {
    case PartKind.Expression:
      return { kind: PartKind.Expression, expression: part.expression, alias: value };
    case PartKind.KeyedExpression:
      return { kind: PartKind.KeyedExpression, key: part.key, expression: part.expression, alias: value };
    default:
      unreachable();
  }
}

/** A node in the `body` of an `NGMicrosyntax`. A name is the `name` of an `NGMicrosyntaxKey`. */
export const enum PartKind {
  /** `NGMicrosyntaxKey` */
  Key,
  /** `NGMicrosyntaxExpression` */
  Expression,
  /** `NGMicrosyntaxKeyedExpression` */
  KeyedExpression,
  /** `NGMicrosyntaxLet` */
  Let,
  /** `NGMicrosyntaxAs` */
  As,
}
export type Part =
  | { readonly kind: PartKind.Key; readonly value: Pinned<Buf> }
  | { readonly kind: PartKind.Expression; readonly expression: Expression; readonly alias: Pinned<Buf> | null }
  | {
      readonly kind: PartKind.KeyedExpression;
      readonly key: Pinned<Buf>;
      readonly expression: Expression;
      readonly alias: Pinned<Buf> | null;
    }
  | { readonly kind: PartKind.Let; readonly key: Pinned<Buf>; readonly value: Pinned<Buf> | null }
  | { readonly kind: PartKind.As; readonly key: Pinned<Buf>; readonly alias: Pinned<Buf> };

/** `TemplateBindingIdentifier` */
export class Identifier implements Value {
  constructor(
    readonly source: Inline<Pinned<Buf>>,
    /** `span.start` */
    readonly start: u32,
  ) {}

  clone(this: Pinned<Identifier>): Identifier {
    return new Identifier(this.source.clone(), this.start);
  }
}

/** `TemplateBinding` */
export const enum BindingKind {
  /** `ExpressionBinding` */
  Expression,
  /** `VariableBinding` */
  Variable,
}
export type Binding =
  | { readonly kind: BindingKind.Expression; readonly end: u32; readonly key: Pinned<Identifier>; readonly value: Expression | null }
  | {
      readonly kind: BindingKind.Variable;
      readonly start: u32;
      readonly key: Pinned<Identifier>;
      readonly value: Pinned<Identifier> | null;
    };

/** `name.charAt(0).toUpperCase() + name.substring(1)`, or the same with `toLowerCase`. */
export function withFirstInCase(name: Bytes, isUpper: boolean): Buf {
  let first: u32 | null = null;
  for (let next: usize = 0; next < name.length;) {
    const char = charInBytes(name, next);
    next = next + char[1];
    first = char[0];
    break;
  }
  if (first === null) return new Buf();
  // A lone surrogate has no other case.
  if (lenUtf16Char(first) > 1 || first === 65533) return Buf.of(name);
  let result: string = "";
  if (isUpper) {
    const list = pinned(vecOf(toUppercaseChar(first).slice()));
    result += textOf(list.all());
  } else {
    const list = pinned(vecOf(toLowercaseChar(first).slice()));
    result += textOf(list.all());
  }
  const ofText = pinned(Buf.ofText(result));
  const from = lenUtf8Char(first);
  ofText.add(from <= name.length ? cut(name, from) : NOTHING);
  return ofText.moved();
}
