"use on demand";

export const enum ResultKind {
  /** No Range header (or unsupported form) — serve 200 with the full body. */
  None,
  /** Serve 206 with `Content-Range: bytes start-end/total`. `end` is inclusive. */
  Satisfiable,
  /** Serve 416 with `Content-Range: bytes * /total`. */
  Unsatisfiable,
}
export type Result =
  { readonly kind: ResultKind.None } | { readonly kind: ResultKind.Satisfiable } | { readonly kind: ResultKind.Unsatisfiable };
