"use on demand";
"use among threads";
import type { CompilerError } from "./diagnostics/index.ts";

/** A variable rename from lowering, serialized for the JS shim. */
export class BindingRenameInfo implements Value {}

/**
 * Main result type returned by the compile function.
 *
 * Upstream returns the rewritten Babel `File` AST by value; the Bun port
 * rewrites `G.Fn` bodies in place, so this carries no AST.
 */
export const enum CompileOutputKind {
  /** No components/hooks found, or all opted out. */
  Unchanged,
  /** At least one function was compiled; bodies were rewritten in place. */
  Changed,
  /**
   * `panicThreshold` escalated a compile error to fatal. Carries the logger
   * events emitted for earlier functions in the file so the caller can flush
   * them before throwing.
   */
  Error,
}
export type CompileOutput =
  | { readonly kind: CompileOutputKind.Unchanged }
  | { readonly kind: CompileOutputKind.Changed }
  | { readonly kind: CompileOutputKind.Error; readonly error: Pinned<CompilerError> };

// From src/react_compiler/compile_result.rs:
// Port of `react_compiler/entrypoint/compile_result.rs`.
