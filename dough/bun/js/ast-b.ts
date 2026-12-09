import type { SymbolRef } from "./base/ref.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import type { Loc } from "./ast.ts";
import { Expr } from "./ast-expr.ts";
import { ArrayBinding } from "./ast-nodes.ts";

/**
 * B is for Binding! Bindings are on the left side of variable
 * declarations (s_local), which is how destructuring assignments
 * are represented in memory. Consider a basic example.
 *
 * ```text
 * let hello = world;
 *     ^       ^
 *     |       E.Identifier
 *     B.Identifier
 * ```
 *
 * Bindings can be nested
 *
 * ```text
 *            B.Array
 *            | B.Identifier
 *            | |
 * let { foo: [ bar ] } = ...
 *     ----------------
 *     B.Object
 * ```
 */

export type BindingData =
  | { readonly kind: BindingTag.BIdentifier; readonly value: BIdentifier }
  | { readonly kind: BindingTag.BArray; readonly value: BArray }
  | { readonly kind: BindingTag.BObject; readonly value: BObject }
  | { readonly kind: BindingTag.BMissing };

export function bindingDataDefault(): BindingData {
  return { kind: BindingTag.BMissing };
}

export class BIdentifier {
  constructor(public ref: SymbolRef) {}
}

export class BProperty {
  constructor(
    readonly flags: u8,
    public key: Expr,
    public value: Binding,
    public defaultValue: Expr | null,
  ) {}

  static defaultValue(bProperty: BProperty): Expr | null {
    "use inline";
    return bProperty.defaultValue;
  }
}

export class BObject {
  constructor(
    readonly properties: Fixed<BProperty>,
    readonly isSingleLine: boolean,
    readonly closeBraceLoc: Loc,
  ) {}

  getProperties(): Fixed<BProperty> {
    "use inline";
    return this.properties;
  }

  propertiesMut(): Fixed<BProperty> {
    "use inline";
    return this.properties;
  }
}

export class BArray {
  constructor(
    readonly items: Fixed<ArrayBinding>,
    readonly hasSpread: boolean,
    readonly isSingleLine: boolean,
  ) {}

  getItems(): Fixed<ArrayBinding> {
    "use inline";
    return this.items;
  }

  itemsMut(): Fixed<ArrayBinding> {
    "use inline";
    return this.items;
  }
}
