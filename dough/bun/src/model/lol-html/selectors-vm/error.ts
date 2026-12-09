"use on demand";

export const enum SelectorErrorKind {
  UnexpectedToken,
  UnexpectedEnd,
  EmptySelector,
  DanglingCombinator,
  UnsupportedPseudoClassOrElement,
  UnsupportedCombinator,
}
export type SelectorError =
  | { readonly kind: SelectorErrorKind.UnexpectedToken }
  | { readonly kind: SelectorErrorKind.UnexpectedEnd }
  | { readonly kind: SelectorErrorKind.EmptySelector }
  | { readonly kind: SelectorErrorKind.DanglingCombinator }
  | { readonly kind: SelectorErrorKind.UnsupportedPseudoClassOrElement }
  | { readonly kind: SelectorErrorKind.UnsupportedCombinator };

export class ThrownSelectorError {
  constructor(readonly error: SelectorError) {}
}
