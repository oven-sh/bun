"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { CompilerDiagnostic, CompilerDiagnosticDetailKind, CompilerError, ErrorCategory } from "../diagnostics/index.ts";
import { type BasicBlock, type HirFunction, InstructionValueKind, TerminalKind } from "../hir/index.ts";

export function validateNoJsxInTryStatement(func: Pinned<HirFunction>): CompilerError {
  const activeTryBlocks = pinned(new Vec<u32>());
  const error = pinned(CompilerError.new());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Remove completed try blocks (retainWhere equivalent)
    activeTryBlocks.retain(id => id !== block.id);
    if (activeTryBlocks.length !== 0) {
      for (const instrId of block.instructions.all()) {
        const instr = func.instructions.room[instrId];
        const x = instr.value;
        if (x.kind === InstructionValueKind.JsxExpression || x.kind === InstructionValueKind.JsxFragment) {
          const loc = x.loc;
          error.pushDiagnostic(
            CompilerDiagnostic.new(
              ErrorCategory.ErrorBoundaries,
              "Avoid constructing JSX within try/catch",
              "React does not immediately render components when JSX is rendered, so any errors from this component will not be caught by the try/catch. To catch errors in rendering a given component, wrap that component in an error boundary. (https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary)",
            ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Avoid constructing JSX within try/catch" }),
          );
        }
      }
    }
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Try) activeTryBlocks.push(terminal.handler);
  }
  return error.moved();
}

// From src/react_compiler/validation/validate_no_jsx_in_try_statement.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
