"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { shown } from "../../rewritable-units.ts";

export class Attribute implements Value {
  constructor(
    readonly name: Bytes,
    readonly value: Bytes,
    readonly raw: Bytes | null,
  ) {}

  getValue(): string {
    return shown(this.value);
  }
}

export const enum AttributeNameErrorKind {
  Empty,
  ForbiddenCharacter,
}
export type AttributeNameError =
  { readonly kind: AttributeNameErrorKind.Empty } | { readonly kind: AttributeNameErrorKind.ForbiddenCharacter };

export class ThrownAttributeNameError {
  constructor(readonly error: AttributeNameError) {}
}
