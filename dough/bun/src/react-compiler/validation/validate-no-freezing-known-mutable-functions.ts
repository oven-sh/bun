"use on demand";
"use among threads";
import { asUtf8 } from "../../../rust/highway.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { CompilerDiagnostic, CompilerDiagnosticDetailKind, ErrorCategory, type SourceLocation } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  AliasingEffectKind,
  type BasicBlock,
  Effect,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  IdentifierNameKind,
  InstructionValueKind,
  type Place,
  type Type,
  isRefOrRefLikeMutableType as reactCompilerHirIsRefOrRefLikeMutableType,
} from "../hir/index.ts";
import { operands, terminalOperands } from "../hir/visitors.ts";

/**
 * Information about a known mutation effect: which identifier is mutated, and
 * the source location of the mutation.
 */
class MutationInfo implements Value {
  constructor(
    readonly valueIdentifier: IdentifierId,
    readonly valueLoc: SourceLocation | null,
  ) {}
}

/**
 * Validates that functions with known mutations (ie due to types) cannot be passed
 * where a frozen value is expected.
 *
 * Because a function that mutates a captured variable is equivalent to a mutable value,
 * and the receiver has no way to avoid calling the function, this pass detects functions
 * with *known* mutations (Mutate or MutateTransitive, not conditional) that are passed
 * where a frozen value is expected and reports an error.
 */
export function validateNoFreezingKnownMutableFunctions(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const diagnostics = pinned(checkNoFreezingKnownMutableFunctions(func, env.identifiers.all(), env.types.all(), env.functions.all()));
  for (const diagnostic of diagnostics.all()) env.recordDiagnostic(diagnostic);
}

function checkNoFreezingKnownMutableFunctions(
  func: Pinned<HirFunction>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
): Records<CompilerDiagnostic> {
  // Maps an identifier to the mutation effect that makes it "known mutable"
  const contextMutationEffects = pinned(IdMap.new<MutationInfo>());
  const diagnostics = pinned(new Records<CompilerDiagnostic>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instructionId of block.instructions.all()) {
      const instr = func.instructions.room[instructionId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal: {
          // Propagate known mutation from the loaded place to the lvalue
          // Propagate known mutation from the stored value to both the
          // instruction lvalue and the StoreLocal's target lvalue
          const mutationInfo = contextMutationEffects.get(x.place.identifier);
          if (mutationInfo !== null) contextMutationEffects.insert(instr.lvalue.identifier, mutationInfo);
          continue;
        }
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const mutationInfo = contextMutationEffects.get(x.value.identifier);
          if (mutationInfo !== null) {
            contextMutationEffects.insert(instr.lvalue.identifier, mutationInfo);
            contextMutationEffects.insert(lvalue.place.identifier, mutationInfo);
          }
          continue;
        }
        case InstructionValueKind.FunctionExpression: {
          const innerFunction = functions[x.loweredFunc.func];
          const aliasingEffects = innerFunction.aliasingEffects;
          if (aliasingEffects !== null) {
            let contextIds: Pinned<IdBitSet<IdentifierId>> | null = null;
            for (const effect of aliasingEffects.all()) {
              if (effect.kind === AliasingEffectKind.Mutate || effect.kind === AliasingEffectKind.MutateTransitive) {
                const value = effect.value;
                // If the mutated value is already known-mutable, propagate
                const knownMutation = contextMutationEffects.get(value.identifier);
                if (knownMutation !== null) {
                  // New known mutation of a context variable
                  contextMutationEffects.insert(instr.lvalue.identifier, knownMutation);
                } else {
                  if (contextIds === null) {
                    const places = innerFunction.context.all();
                    const set = pinned(IdBitSet.new<IdentifierId>());
                    for (const place of places) set.insert(place.identifier);
                    contextIds = set;
                  }
                  if (contextIds.contains(value.identifier) && !isRefOrRefLikeMutableType(value.identifier, identifiers, types)) {
                    contextMutationEffects.insert(instr.lvalue.identifier, new MutationInfo(value.identifier, value.loc));
                    break;
                  }
                }
              } else if (
                effect.kind === AliasingEffectKind.MutateConditionally ||
                effect.kind === AliasingEffectKind.MutateTransitiveConditionally
              ) {
                // Only propagate existing known mutations for conditional effects
                const knownMutation = contextMutationEffects.get(effect.value.identifier);
                if (knownMutation !== null) contextMutationEffects.insert(instr.lvalue.identifier, knownMutation);
              }
            }
          }
          continue;
        }
      }
      if (contextMutationEffects.isEmpty()) continue;
      // For all other instruction kinds, check operands for freeze violations
      const iterator = pinned(operands(instr.value, functions));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        checkOperandForFreezeViolation(operand, contextMutationEffects, identifiers, diagnostics);
      }
    }
    // Also check terminal operands
    if (contextMutationEffects.isEmpty()) continue;
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      checkOperandForFreezeViolation(operand, contextMutationEffects, identifiers, diagnostics);
    }
  }
  return diagnostics.moved();
}

/** If an operand with Effect::Freeze is a known-mutable function, emit a diagnostic. */
function checkOperandForFreezeViolation(
  operand: Pinned<Place>,
  contextMutationEffects: Pinned<IdMap<IdentifierId, MutationInfo>>,
  identifiers: Lasting<Identifier[]>,
  diagnostics: Pinned<Records<CompilerDiagnostic>>,
): void {
  if (operand.effect === Effect.Freeze) {
    const mutationInfo = contextMutationEffects.get(operand.identifier);
    if (mutationInfo !== null) diagnostics.push(freezeViolationDiagnostic(operand, mutationInfo, identifiers));
  }
}

function freezeViolationDiagnostic(
  operand: Pinned<Place>,
  mutationInfo: MutationInfo,
  identifiers: Lasting<Identifier[]>,
): CompilerDiagnostic {
  "use cold";
  const identifier = identifiers[mutationInfo.valueIdentifier];
  const name = identifier.name;
  const variableName = name !== null && name.kind === IdentifierNameKind.Named ? `\`${asUtf8(name.value)}\`` : "a local variable";
  return CompilerDiagnostic.new(
    ErrorCategory.Immutability,
    "Cannot modify local variables after render completes",
    `This argument is a function which may reassign or mutate ${variableName} after render, which can cause inconsistent behavior on subsequent renders. Consider using state instead`,
  )
    .withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: operand.loc,
      message: `This function may (indirectly) reassign or modify ${variableName} after render`,
    })
    .withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc: mutationInfo.valueLoc, message: `This modifies ${variableName}` });
}

/** Check if an identifier's type is a ref or ref-like mutable type. */
function isRefOrRefLikeMutableType(identifierId: IdentifierId, identifiers: Lasting<Identifier[]>, types: Lasting<Type[]>): boolean {
  "use inline";
  const identifier = identifiers[identifierId];
  return reactCompilerHirIsRefOrRefLikeMutableType(types[identifier.type_]);
}

// From src/react_compiler/validation/validate_no_freezing_known_mutable_functions.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
