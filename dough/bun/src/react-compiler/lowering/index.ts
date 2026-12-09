"use on demand";
"use among threads";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { CompilerDiagnostic, ErrorCategory } from "../diagnostics/index.ts";

/** Why a function that is nested more deeply than there is stack for is not compiled. */
export function nestedTooDeeply(): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(ErrorCategory.Todo, "Support functions of this size", "The function body is nested too deeply");
}

/** `Environment.hasStack` for what has no `Environment` at hand. */
export function threadHasStack(): boolean {
  return isSafeToRecurse(init());
}

// From src/react_compiler/lowering/mod.rs:
// Port of `react_compiler_lowering` reading `bun_ast` directly.
