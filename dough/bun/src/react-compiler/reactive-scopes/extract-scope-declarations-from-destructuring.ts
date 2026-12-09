"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet } from "../hir/id-map.ts";
import {
  type DeclarationId,
  type IdentifierId,
  InstructionKind,
  InstructionValueKind,
  LValue,
  OfIdentifierId,
  type Pattern,
  Place,
  paramPatternPlace,
  withLvalueOfInstructionValue,
} from "../hir/index.ts";
import {
  type ReactiveFunction,
  ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  type ReactiveValue,
  ReactiveValueKind,
  getValueOfReactiveValue,
} from "../hir/reactive.ts";
import { mapPatternOperands, patternOperands } from "../hir/visitors.ts";
import {
  ReactiveFunctionTransformTraverseScope,
  ReactiveFunctionTransformVisitInstruction,
  type Transformed,
  TransformedKind,
  transformReactiveFunction,
} from "./visitors.ts";

/**
 * Extracts scope declarations from destructuring patterns where some bindings
 * are scope declarations and others aren't.
 * TS: `extractScopeDeclarationsFromDestructuring`
 */
export function extractScopeDeclarationsFromDestructuring(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const declared = pinned(IdBitSet.new<DeclarationId>());
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const identifier = env.identifiers.room[place.identifier];
    declared.insert(identifier.declarationId);
  }
  const transform = pinned(new Transform(env));
  const state = pinned(new ExtractState(declared.moved()));
  transformReactiveFunction(func, transform, state);
}

class ExtractState implements Value {
  constructor(readonly declared: Inline<Pinned<IdBitSet<DeclarationId>>>) {}
}

class Transform implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  visitScope(this: Pinned<Transform>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<ExtractState>): void {
    const scopeData = this.env.scopes.room[scope.scope];
    const all = scopeData.declarations.all();
    const declIds = pinned(new Vec<u32>());
    declIds.reserve(all.length);
    for (const [, d] of all) {
      const identifier = this.env.identifiers.room[d.identifier];
      declIds.push(identifier.declarationId);
    }
    for (const declId of declIds.all()) state.declared.insert(declId);
    ReactiveFunctionTransformTraverseScope(this, scope, state);
  }

  transformInstruction(this: Pinned<Transform>, instruction: Pinned<ReactiveInstruction>, state: Pinned<ExtractState>): Transformed {
    ReactiveFunctionTransformVisitInstruction(this, instruction, state);
    let extraInstructions: Pinned<Records<ReactiveInstruction>> | null = null;
    const x = instruction.value;
    if (x.kind === ReactiveValueKind.Instruction && x.value.kind === InstructionValueKind.Destructure) {
      let lvalue = x.value.lvalue;
      const loc = x.value.loc;
      // Check if this is a mixed destructuring (some declared, some not)
      const reassigned = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
      let hasDeclaration: boolean = false;
      const iterator = pinned(patternOperands(lvalue.pattern));
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        const identifier = this.env.identifiers.room[place.identifier];
        if (state.declared.contains(identifier.declarationId)) reassigned.insert(place.identifier);
        else hasDeclaration = true;
      }
      if (!hasDeclaration) {
        // All reassignments
        lvalue = lvalue.withKind(InstructionKind.Reassign);
        instruction.value = {
          kind: ReactiveValueKind.Instruction,
          value: withLvalueOfInstructionValue(getValueOfReactiveValue(instruction.value), lvalue),
        } as ReactiveValue;
      } else if (reassigned.all.length !== 0) {
        // Mixed: replace reassigned items with temporaries and emit separate assignments
        const renamed = pinned(new Vec<[Pinned<Place>, Pinned<Place>]>());
        const instrLoc = instruction.loc;
        // reborrow
        const env = this.env;
        const ref = new Ref<Pattern>(lvalue.pattern);
        mapPatternOperands(ref, place => {
          if (!reassigned.has(place.identifier)) return place;
          // Create a temporary place (matches TS clonePlaceToTemporary)
          const tempId = env.nextIdentifierId();
          // Copy type from original identifier to temporary
          const originalType = env.identifiers.room[place.identifier].type_;
          env.identifiers.room[tempId].type_ = originalType;
          // Set identifier loc to the place's source location
          // (matches TS makeTemporaryIdentifier which receives place.loc)
          env.identifiers.room[tempId].loc = place.loc;
          env.promoteTemporary(tempId);
          // GeneratedSource — matches TS createTemporaryPlace
          const temporary = pinned(new Place(/* identifier */ tempId, place.effect, place.reactive, /* loc */ null));
          renamed.push([place.clone(), temporary.clone()]);
          return temporary;
        });
        lvalue = lvalue.withPattern(ref.value);
        instruction.value = {
          kind: ReactiveValueKind.Instruction,
          value: withLvalueOfInstructionValue(getValueOfReactiveValue(instruction.value), lvalue),
        } as ReactiveValue;
        // Build extra StoreLocal instructions for each renamed place
        const extra = pinned(new Records<ReactiveInstruction>());
        const all = renamed.all();
        for (const [original, temporary] of all) {
          extra.push(
            new ReactiveInstruction(
              instruction.id,
              /* lvalue */ null,
              {
                kind: ReactiveValueKind.Instruction,
                value: {
                  kind: InstructionValueKind.StoreLocal,
                  lvalue: new LValue(original.moved(), InstructionKind.Reassign),
                  value: temporary,
                  typeAnnotation: null,
                  loc,
                },
              },
              instrLoc,
            ),
          );
        }
        extraInstructions = extra;
      }
    }
    // Update state.declared with declarations from the instruction(s)
    if (extraInstructions !== null) {
      // Process the original instruction
      updateDeclaredFromInstruction(instruction, this.env, state);
      // Process extra instructions
      for (const extra of extraInstructions.all()) updateDeclaredFromInstruction(extra, this.env, state);
    } else {
      updateDeclaredFromInstruction(instruction, this.env, state);
    }
    if (extraInstructions !== null) {
      // Clone the original instruction and build the replacement list
      const allInstructions = pinned(new Vec<ReactiveStatement>());
      allInstructions.push({ kind: ReactiveStatementKind.Instruction, value: pinned(instruction.clone()) });
      for (const item of extraInstructions.all()) allInstructions.push({ kind: ReactiveStatementKind.Instruction, value: item });
      return { kind: TransformedKind.ReplaceMany, value: allInstructions };
    }
    return { kind: TransformedKind.Keep };
  }
}

function updateDeclaredFromInstruction(instr: Pinned<ReactiveInstruction>, env: Pinned<Environment>, state: Pinned<ExtractState>): void {
  const x = instr.value;
  if (x.kind === ReactiveValueKind.Instruction) {
    const iv = x.value;
    let lvalue: Pinned<LValue>;
    switch (iv.kind) {
      case InstructionValueKind.DeclareContext:
        lvalue = iv.lvalue;
        break;
      case InstructionValueKind.StoreContext:
        lvalue = iv.lvalue;
        break;
      case InstructionValueKind.DeclareLocal:
        lvalue = iv.lvalue;
        break;
      case InstructionValueKind.StoreLocal:
        lvalue = iv.lvalue;
        break;
      case InstructionValueKind.Destructure: {
        const lvalue = iv.lvalue;
        if (lvalue.kind !== InstructionKind.Reassign) {
          const iterator = pinned(patternOperands(lvalue.pattern));
          for (let place = iterator.next(); place !== null; place = iterator.next()) {
            const identifier = env.identifiers.room[place.identifier];
            state.declared.insert(identifier.declarationId);
          }
          return;
        }
        return;
      }
      default:
        return;
    }
    if (lvalue.kind !== InstructionKind.Reassign) {
      const identifier = env.identifiers.room[lvalue.place.identifier];
      state.declared.insert(identifier.declarationId);
    }
  }
}

// From src/react_compiler/reactive_scopes/extract_scope_declarations_from_destructuring.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
