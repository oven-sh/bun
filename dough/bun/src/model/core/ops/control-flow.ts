"use on demand";

export const enum ControlFlowKind {
  Continue,
  Break,
}
export type ControlFlow<B, C> =
  { readonly kind: ControlFlowKind.Continue; readonly value: C } | { readonly kind: ControlFlowKind.Break; readonly value: B };
