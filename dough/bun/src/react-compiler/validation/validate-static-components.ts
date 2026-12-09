"use on demand";
"use among threads";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  ErrorCategory,
  type SourceLocation,
} from "../diagnostics/index.ts";
import { IdMap } from "../hir/id-map.ts";
import { type BasicBlock, type HirFunction, InstructionValueKind, JsxTagKind, type Place } from "../hir/index.ts";

/**
 * Validates that components used in JSX are not dynamically created during render.
 *
 * Returns a CompilerError containing all diagnostics found (may be empty).
 * Called via `env.logErrors()` pattern in Pipeline.ts.
 */
export function validateStaticComponents(func: Pinned<HirFunction>): CompilerError {
  const error = pinned(CompilerError.new());
  const knownDynamicComponents = pinned(IdMap.new<SourceLocation | null>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Process phis: propagate dynamic component knowledge through phi nodes
    outer2: for (const phi of block.phis.all()) {
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const count = Math.min(keys.length, entriesValues.length);
      for (let i2 = 0; i2 < count; i2++) {
        const operand = entriesValues[i2];
        const loc = knownDynamicComponents.get_2(operand.identifier);
        if (loc !== undefined) {
          knownDynamicComponents.insert_4(phi.place.identifier, loc);
          continue outer2;
        }
      }
    }
    // Process instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const value = instr.value;
      switch (value.kind) {
        case InstructionValueKind.FunctionExpression:
          knownDynamicComponents.insert_4(lvalueId, value.loc);
          break;
        case InstructionValueKind.NewExpression:
          knownDynamicComponents.insert_4(lvalueId, value.loc);
          break;
        case InstructionValueKind.MethodCall:
          knownDynamicComponents.insert_4(lvalueId, value.loc);
          break;
        case InstructionValueKind.CallExpression:
          knownDynamicComponents.insert_4(lvalueId, value.loc);
          break;
        case InstructionValueKind.LoadLocal: {
          const loc = knownDynamicComponents.get_2(value.place.identifier);
          if (loc !== undefined) knownDynamicComponents.insert_4(lvalueId, loc);
          break;
        }
        case InstructionValueKind.StoreLocal: {
          const { lvalue, value: val } = value;
          const loc = knownDynamicComponents.get_2(val.identifier);
          if (loc !== undefined) {
            knownDynamicComponents.insert_4(lvalueId, loc);
            knownDynamicComponents.insert_4(lvalue.place.identifier, loc);
          }
          break;
        }
        case InstructionValueKind.JsxExpression: {
          const tag = value.tag;
          if (tag.kind === JsxTagKind.Place) {
            const tagPlace = tag.value;
            const location = knownDynamicComponents.get_2(tagPlace.identifier);
            if (location !== undefined) {
              const diagnostic = pinned(
                CompilerDiagnostic.new(
                  ErrorCategory.StaticComponents,
                  "Cannot create components during render",
                  "Components created during render will reset their state each time they are created. Declare components outside of render",
                )
                  .withDetail({
                    kind: CompilerDiagnosticDetailKind.Error,
                    loc: tagPlace.loc,
                    message: "This component is created during render",
                  })
                  .withDetail({
                    kind: CompilerDiagnosticDetailKind.Error,
                    loc: location,
                    message: "The component is created during render here",
                  }),
              );
              error.pushDiagnostic(diagnostic);
            }
          }
          break;
        }
      }
    }
  }
  return error.moved();
}

// From src/react_compiler/validation/validate_static_components.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
