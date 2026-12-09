"use on demand";

export const enum BoundKind {
  Included,
  Excluded,
  Unbounded,
}
export type Bound<T> =
  | { readonly kind: BoundKind.Included; readonly value: T }
  | { readonly kind: BoundKind.Excluded; readonly value: T }
  | { readonly kind: BoundKind.Unbounded };
