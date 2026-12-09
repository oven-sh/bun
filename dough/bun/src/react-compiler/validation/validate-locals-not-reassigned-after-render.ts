"use on demand";
"use among threads";
import { USIZE_MAX } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { CompilerDiagnostic, CompilerDiagnosticDetailKind, ErrorCategory, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  Effect,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  IdentifierNameKind,
  InstructionValueKind,
  type LoweredFunction,
  type Place,
  type Type,
} from "../hir/index.ts";
import { lvalues, operands, terminalOperands } from "../hir/visitors.ts";

/**
 * Validates that local variables cannot be reassigned after render.
 * This prevents a category of bugs in which a closure captures a
 * binding from one render but does not update.
 */
export function validateLocalsNotReassignedAfterRender(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const contextVariables = pinned(IdBitSet.default<IdentifierId>());
  const diagnostics = pinned(new Records<CompilerDiagnostic>());
  const reassignment = getContextReassignment(
    func,
    env.identifiers.all(),
    env.types.all(),
    env.functions.all(),
    env,
    contextVariables,
    { kind: NestingKind.Outer },
    diagnostics,
  );
  // Record accumulated errors (from async function checks in inner functions) first
  for (const diagnostic of diagnostics.all()) env.recordDiagnostic(diagnostic);
  // Then record the top-level reassignment error if any
  if (reassignment !== null) {
    const variableName = formatVariableName(reassignment, env.identifiers.all());
    env.recordDiagnostic(
      CompilerDiagnostic.new(
        ErrorCategory.Immutability,
        "Cannot reassign variable after render completes",
        `Reassigning ${variableName} after render has completed can cause inconsistent behavior on subsequent renders. Consider using state instead`,
      ).withDetail({
        kind: CompilerDiagnosticDetailKind.Error,
        loc: reassignment.loc,
        message: `Cannot reassign ${variableName} after render completes`,
      }),
    );
  }
}

/**
 * Format a variable name for error messages. Uses the named identifier if
 * available, otherwise falls back to "variable".
 */
function formatVariableName(place: Pinned<Place>, identifiers: Lasting<Identifier[]>): string {
  "use inline";
  const identifier = identifiers[place.identifier];
  const name = identifier.name;
  if (name !== null && name.kind === IdentifierNameKind.Named) {
    const name2 = name.value;
    return `\`${asUtf8(name2)}\``;
  }
  return "variable";
}

const enum NestingKind {
  Outer,
  FunctionExpression,
}
type Nesting = { readonly kind: NestingKind.Outer } | { readonly kind: NestingKind.FunctionExpression; readonly isAsync: boolean };

/**
 * Recursively checks whether a function (or its dependencies) reassigns a
 * context variable. Returns the reassigned place if found, or None.
 *
 * Side effects: accumulates async-function reassignment diagnostics into `diagnostics`.
 */
function getContextReassignment(
  func: Pinned<HirFunction>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
  env: Pinned<Environment>,
  contextVariables: Pinned<IdBitSet<IdentifierId>>,
  nesting: Nesting,
  diagnostics: Pinned<Records<CompilerDiagnostic>>,
): Pinned<Place> | null {
  if (!env.hasStack()) return null;
  let isFunctionExpression: boolean;
  let isAsync: boolean;
  if (nesting.kind === NestingKind.Outer) {
    isFunctionExpression = false;
    isAsync = false;
  } else {
    const nestingIsAsync = nesting.isAsync;
    isFunctionExpression = true;
    isAsync = nestingIsAsync;
  }
  // Maps identifiers to the place that they reassign
  const reassigningFunctions = pinned(IdMap.new_2<Pinned<Place>>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instructionId of block.instructions.all()) {
      const instr = func.instructions.room[instructionId];
      const x = instr.value;
      let loweredFunc: LoweredFunction;
      switch (x.kind) {
        case InstructionValueKind.FunctionExpression:
          loweredFunc = x.loweredFunc;
          break;
        case InstructionValueKind.ObjectMethod:
          loweredFunc = x.loweredFunc;
          break;
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const reassignmentPlace = reassigningFunctions.get(x.value.identifier);
          if (reassignmentPlace !== null) {
            const reassignmentPlace2 = pinned(reassignmentPlace.clone());
            reassigningFunctions.insert_2<Pinned<Place>>(lvalue.place.identifier, reassignmentPlace2.clone());
            reassigningFunctions.insert_2<Pinned<Place>>(instr.lvalue.identifier, reassignmentPlace2);
          }
          continue;
        }
        case InstructionValueKind.LoadLocal: {
          const reassignmentPlace = reassigningFunctions.get(x.place.identifier);
          if (reassignmentPlace !== null) reassigningFunctions.insert_2<Pinned<Place>>(instr.lvalue.identifier, reassignmentPlace.clone());
          continue;
        }
        case InstructionValueKind.DeclareContext: {
          const lvalue = x.lvalue;
          if (!isFunctionExpression) contextVariables.insert(lvalue.place.identifier);
          continue;
        }
        case InstructionValueKind.StoreContext: {
          const { lvalue, value } = x;
          // If we're inside a function expression and the target is a
          // context variable from the outer scope, this is a reassignment
          if (isFunctionExpression && contextVariables.contains(lvalue.place.identifier)) return lvalue.place.clone();
          // In the outer function, track context variables
          if (!isFunctionExpression) contextVariables.insert(lvalue.place.identifier);
          // Propagate reassigning function info through StoreContext
          const reassignmentPlace = reassigningFunctions.get(value.identifier);
          if (reassignmentPlace !== null) {
            const reassignmentPlace2 = pinned(reassignmentPlace.clone());
            reassigningFunctions.insert_2<Pinned<Place>>(lvalue.place.identifier, reassignmentPlace2.clone());
            reassigningFunctions.insert_2<Pinned<Place>>(instr.lvalue.identifier, reassignmentPlace2);
          }
          continue;
        }
        default: {
          // Whichever of the operands are checked, there is nothing to find.
          if (reassigningFunctions.isEmpty()) {
            const iterator = pinned(operands(instr.value, functions));
            let found: boolean = true;
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              if (operand.effect === Effect.Unknown) {
                found = false;
                break;
              }
            }
            if (found) continue;
          }
          // For calls with noAlias signatures, only check the callee/receiver
          // (not args) to avoid false positives from callbacks that reassign
          // context variables. They come first.
          const x = instr.value;
          let checked: usize;
          matched2: {
            switch (x.kind) {
              case InstructionValueKind.CallExpression:
                if (env.hasNoAliasSignature(x.callee.identifier)) {
                  checked = 1;
                  break matched2;
                }
                break;
              case InstructionValueKind.TaggedTemplateExpression: {
                const callee = x.tag;
                if (env.hasNoAliasSignature(callee.identifier)) {
                  checked = 1;
                  break matched2;
                }
                break;
              }
              case InstructionValueKind.MethodCall:
                if (env.hasNoAliasSignature(x.property.identifier)) {
                  checked = 2;
                  break matched2;
                }
                break;
            }
            checked = USIZE_MAX;
          }
          const iterator = pinned(operands(instr.value, functions));
          let count = 0;
          while (count < checked) {
            const operand = iterator.next();
            if (operand === null) break;
            count++;
            // Invariant: effects must be inferred before this pass runs
            if (operand.effect === Effect.Unknown) {
              diagnostics.push(
                CompilerDiagnostic.from(
                  coldInvariant("Expected effects to be inferred prior to ValidateLocalsNotReassignedAfterRender", null, null),
                ),
              );
              return null;
            }
            const place = reassigningFunctions.get(operand.identifier);
            if (place !== null) {
              const reassignmentPlace = pinned(place.clone());
              // Functions that reassign local variables are inherently
              // mutable and unsafe to pass where a frozen value is expected.
              if (operand.effect === Effect.Freeze) return reassignmentPlace;
              // If the operand is not frozen but does reassign, then the
              // lvalues of the instruction could also be reassigning
              const iterator = pinned(lvalues(instr));
              for (let lvalue = iterator.next(); lvalue !== null; lvalue = iterator.next()) {
                reassigningFunctions.insert_2<Pinned<Place>>(lvalue.identifier, reassignmentPlace.clone());
              }
            }
          }
          continue;
        }
      }
      const innerFunction = functions[loweredFunc.func];
      const innerIsAsync = isAsync || innerFunction.isAsync;
      // Recursively check the inner function
      let reassignment = getContextReassignment(
        innerFunction,
        identifiers,
        types,
        functions,
        env,
        contextVariables,
        { kind: NestingKind.FunctionExpression, isAsync: innerIsAsync },
        diagnostics,
      );
      // If the function itself doesn't reassign, check if one of its
      // dependencies (operands) is a reassigning function
      if (reassignment === null) {
        for (const item of innerFunction.context.all()) {
          const reassignmentPlace = reassigningFunctions.get(item.identifier);
          if (reassignmentPlace !== null) {
            reassignment = reassignmentPlace.clone();
            break;
          }
        }
      }
      // If the function or its dependencies reassign, handle it
      if (reassignment !== null) {
        if (innerIsAsync) {
          // Async functions that reassign get an immediate error
          const variableName = formatVariableName(reassignment, identifiers);
          diagnostics.push(
            CompilerDiagnostic.new(
              ErrorCategory.Immutability,
              "Cannot reassign variable in async function",
              "Reassigning a variable in an async function can cause inconsistent behavior on subsequent renders. Consider using state instead",
            ).withDetail({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: reassignment.loc,
              message: `Cannot reassign ${variableName}`,
            }),
          );
          // Return null (don't propagate further) — matches TS behavior
          return null;
        }
        // Propagate reassignment info on the lvalue
        reassigningFunctions.insert_2<Pinned<Place>>(instr.lvalue.identifier, reassignment.clone());
      }
    }
    // Check terminal operands for reassigning functions
    if (reassigningFunctions.isEmpty()) continue;
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      const reassignmentPlace = reassigningFunctions.get(operand.identifier);
      if (reassignmentPlace !== null) return reassignmentPlace.clone();
    }
  }
  return null;
}

// From src/react_compiler/validation/validate_locals_not_reassigned_after_render.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
