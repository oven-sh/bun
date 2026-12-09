import { isText } from "../rust/bytes.ts";
import { isValidRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { ERequireString } from "./ast-e-2.ts";
import { ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";

export const enum BareStatementNamespaceKind {
  None,
  /** `import(x);`, `await import(x);`, `[await] import(x).catch/finally(..);` */
  Import,
  /** `require(x);` / `await require(x);` (the bool: awaited) */
  Require,
}
export type BareStatementNamespace =
  | { readonly kind: BareStatementNamespaceKind.None }
  | { readonly kind: BareStatementNamespaceKind.Import; readonly value: SymbolRef }
  | { readonly kind: BareStatementNamespaceKind.Require; readonly a: ERequireString; readonly b: boolean };

/**
 * Classify an expression statement whose value is a discarded
 * `import()` / `require()` result.
 */
export function bareStatementNamespace(value: ExprData): BareStatementNamespace {
  const awaited = value.kind === ExprTag.EAwait;
  let e: ExprData = value.kind === ExprTag.EAwait ? value.value.value.data : value;
  // `.catch` / `.finally` on the import() promise, not on a namespace.
  if (e.kind === ExprTag.ECall) {
    const call = e.value;
    const data = call.target.data;
    if (data.kind === ExprTag.EDot) {
      const dot = data.value;
      const slice = dot.name;
      if (isText(slice, "catch") || isText(slice, "finally")) {
        const data2 = dot.target.data;
        if (data2.kind === ExprTag.EImport) e = dot.target.data;
      }
    }
  }
  if (e.kind === ExprTag.EImport && isValidRef(e.value.namespaceRef)) {
    const im = e.value;
    return { kind: BareStatementNamespaceKind.Import, value: im.namespaceRef };
  }
  if (e.kind === ExprTag.ERequireString) {
    const req = e.value;
    return { kind: BareStatementNamespaceKind.Require, a: req, b: awaited };
  }
  return { kind: BareStatementNamespaceKind.None };
}
