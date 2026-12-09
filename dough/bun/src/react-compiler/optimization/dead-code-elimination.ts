"use on demand";
"use among threads";
import { type Bytes } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import { type Environment, OutputMode } from "../hir/environment.ts";
import { IdBitSet } from "../hir/id-map.ts";
import {
  type ArrayPatternElement,
  ArrayPatternElementKind,
  type BasicBlock,
  type BlockId,
  BlockKind,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  type IdentifierName,
  type Instruction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  PatternKind,
  type Place,
  type Terminal,
  TerminalKind,
  cloneObjectPropertyOrSpread,
  identifierNameValue,
} from "../hir/index.ts";
import { HookKind } from "../hir/object-shape.ts";
import { operands, patternOperands, terminalOperands } from "../hir/visitors.ts";
import { valueMayThrow } from "./prune-maybe-throws.ts";

/**
 * Implements dead-code elimination, eliminating instructions whose values are unused.
 *
 * Note that unreachable blocks are already pruned during HIR construction.
 *
 * Corresponds to TS `deadCodeElimination(fn: HIRFunction): void`.
 */
export function deadCodeElimination(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Phase 1: Find/mark all referenced identifiers
  const state = pinned(findReferencedIdentifiers(func, env, true));
  // Phase 2: Prune / sweep unreferenced identifiers and instructions
  const instructions = func.instructions;
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    // Remove unused phi nodes
    block.phis.retain(phi => isIdOrNameUsed(state, env.identifiers.all(), phi.place.identifier));
    if (state.hasUnmarkedInstruction) {
      block.instructions.retain(instrId => {
        // Remove instructions with unused lvalues
        const instr = instructions.room[instrId];
        return isIdOrNameUsed(state, env.identifiers.all(), instr.lvalue.identifier);
      });
    }
    // Rewrite the retained instructions (not the block value)
    const retainedCount = block.instructions.length;
    for (let i = 0; i < retainedCount; i++) {
      const at = block.instructions.room[i];
      const instr = instructions.room[at];
      const x = instr.value;
      let isDestructure: boolean;
      if (x.kind === InstructionValueKind.Destructure) {
        isDestructure = true;
      } else if (x.kind === InstructionValueKind.StoreLocal) {
        isDestructure = false;
      } else {
        // Nothing else is rewritten.
        continue;
      }
      const isBlockValue = block.kind !== BlockKind.Block && i === retainedCount - 1;
      // To read a property that nothing uses can throw as well.
      const isCaughtDestructure = isDestructure && isCaught(block.terminal);
      if (!isBlockValue && !isCaughtDestructure) rewriteInstruction(instr, state, env);
    }
  }
  // Remove unused context variables
  func.context.retain(ctxVar => isIdOrNameUsed(state, env.identifiers.all(), ctxVar.identifier));
}

/** State for tracking referenced identifiers during mark phase. */
class State implements Value {
  constructor(
    /** SSA-specific usages (by IdentifierId) */
    readonly identifiers: Inline<Pinned<IdBitSet<IdentifierId>>>,
    /** Named variable usages (any version) */
    readonly named: Inline<Pinned<HashSet<Bytes, typeof OfBytes3>>>,
    /** Whether the last walk passed over an instruction without marking its lvalue. */
    public hasUnmarkedInstruction: boolean,
  ) {}

  moved(): State {
    return new State(this.identifiers.moved(), this.named.moved(), this.hasUnmarkedInstruction);
  }

  static new(env: Pinned<Environment>): State {
    "use inline";
    return new State(IdBitSet.withIds(env.identifiers.length), HashSet.default2(OfBytes3), false);
  }

  count(this: Pinned<State>): usize {
    return this.identifiers.len;
  }
}

/** Mark an identifier as being referenced (not dead code). */
function reference(state: Pinned<State>, identifiers: Lasting<Identifier[]>, identifierId: IdentifierId): void {
  // Its name went in with the first reference.
  if (state.identifiers.insert(identifierId)) {
    const name = identifiers[identifierId].name;
    if (name !== null) referenceName(state, name);
  }
}

function referenceName(state: Pinned<State>, name: IdentifierName): void {
  "use noinline";
  state.named.insert(identifierNameValue(name));
}

/**
 * Check if any version of the given identifier is used somewhere.
 * Checks both the specific SSA id and (for named identifiers) any usage of that name.
 */
function isIdOrNameUsed(state: Pinned<State>, identifiers: Lasting<Identifier[]>, identifierId: IdentifierId): boolean {
  "use inline";
  if (state.identifiers.contains(identifierId)) return true;
  const name = identifiers[identifierId].name;
  return name !== null && isNameUsed(state, name);
}

function isNameUsed(state: Pinned<State>, name: IdentifierName): boolean {
  "use noinline";
  const result = identifierNameValue(name);
  return state.named.has(result);
}

/** Check if this specific SSA id is used. */
function isIdUsed(state: Pinned<State>, identifierId: IdentifierId): boolean {
  "use inline";
  return state.identifiers.contains(identifierId);
}

/** Mark the operands of an instruction, as TS `eachInstructionValueOperand` gives them. */
function referenceOperands(state: Pinned<State>, env: Pinned<Environment>, value: InstructionValue): void {
  "use inline";
  const iterator = pinned(operands(value, env.functions.all()));
  for (let place = iterator.next(); place !== null; place = iterator.next()) reference(state, env.identifiers.all(), place.identifier);
}

/**
 * Keep the declaration of each variable that a retained reassignment assigns.
 *
 * Not in upstream, which prunes a declaration once nothing reads the variable. A store
 * to such a variable can still be retained: as the last instruction of a non-`Block`
 * block (a catch handler, a `for..of` test), or for its own value (`f(v = 1)`).
 * `rewriteInstructionKindsBasedOnReassignment` then makes the first store left
 * the declaration, in a scope that need not enclose the other stores.
 */
function referenceReassignedVariables(state: Pinned<State>, identifiers: Lasting<Identifier[]>, value: InstructionValue): void {
  if (value.kind === InstructionValueKind.StoreLocal) {
    const lvalue = value.lvalue;
    if (lvalue.kind === InstructionKind.Reassign) {
      reference(state, identifiers, lvalue.place.identifier);
      return;
    }
  }
  if (value.kind === InstructionValueKind.Destructure) {
    const lvalue = value.lvalue;
    if (lvalue.kind === InstructionKind.Reassign) {
      const iterator = pinned(patternOperands(lvalue.pattern));
      for (let place = iterator.next(); place !== null; place = iterator.next()) reference(state, identifiers, place.identifier);
    }
  }
}

/** What throws in a block that ends so goes to a handler. */
function isCaught(terminal: Terminal): boolean {
  "use inline";
  if (terminal.kind === TerminalKind.MaybeThrow && terminal.handler !== null) return true;
  return false;
}

/**
 * Phase 1: Find all referenced identifiers via fixed-point iteration.
 * `preserveCaughtThrows`: upstream takes `try { props.a.b; } catch { return null; }` for nothing.
 */
function findReferencedIdentifiers(func: Pinned<HirFunction>, env: Pinned<Environment>, preserveCaughtThrows: boolean): State {
  const hasLoop = hasBackEdge(func);
  const state = pinned(State.new(env));
  let size: usize;
  for (;;) {
    size = state.count();
    state.hasUnmarkedInstruction = false;
    // In reverse order (postorder - successors before predecessors)
    const all = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    for (let i = all.length - 1; i >= 0; i--) {
      const block = all[i];
      // Mark terminal operands
      const iterator = pinned(terminalOperands(block.terminal));
      for (let place = iterator.next(); place !== null; place = iterator.next()) reference(state, env.identifiers.all(), place.identifier);
      // Process instructions in reverse order
      const instrCount = block.instructions.length;
      for (let i2 = instrCount - 1; i2 >= 0; i2--) {
        const instrId = block.instructions.room[i2];
        const instr = func.instructions.room[instrId];
        const isBlockValue = block.kind !== BlockKind.Block && i2 === instrCount - 1;
        if (isBlockValue) {
          // Last instr of a value block is never eligible for pruning
          reference(state, env.identifiers.all(), instr.lvalue.identifier);
          referenceOperands(state, env, instr.value);
          // Nor is it rewritten, so every variable it reassigns stays assigned.
          // A Destructure is left to rewrite_instruction, which prunes the
          // pattern entries that nothing reads.
          // Such a Destructure is not rewritten.
          referenceReassignedVariables(state, env.identifiers.all(), instr.value);
        } else if (
          isIdOrNameUsed(state, env.identifiers.all(), instr.lvalue.identifier) ||
          (preserveCaughtThrows && isCaught(block.terminal) && valueMayThrow(instr.value)) ||
          !pruneableValue(instr.value, state, env)
        ) {
          // That it throws can be seen, even where nothing uses what it gives.
          reference(state, env.identifiers.all(), instr.lvalue.identifier);
          const x = instr.value;
          if (x.kind === InstructionValueKind.StoreLocal) {
            const { lvalue, value } = x;
            // If this is a Let/Const declaration, mark the initializer as referenced
            // only if the SSA'd lval is also referenced
            if (lvalue.kind === InstructionKind.Reassign || isIdUsed(state, lvalue.place.identifier))
              reference(state, env.identifiers.all(), value.identifier);
            referenceReassignedVariables(state, env.identifiers.all(), instr.value);
          } else {
            referenceOperands(state, env, instr.value);
            if (preserveCaughtThrows && isCaught(block.terminal)) referenceReassignedVariables(state, env.identifiers.all(), instr.value);
          }
        } else {
          state.hasUnmarkedInstruction = true;
        }
      }
      // Mark phi operands if phi result is used
      for (const phi of block.phis.all()) {
        if (isIdOrNameUsed(state, env.identifiers.all(), phi.place.identifier)) {
          const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
          const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
          const count = Math.min(keys.length, entriesValues.length);
          for (let i2 = 0; i2 < count; i2++) {
            const operand = entriesValues[i2];
            reference(state, env.identifiers.all(), operand.identifier);
          }
        }
      }
    }
    if (!(state.count() > size && hasLoop)) break;
  }
  return state.moved();
}

/** By id: kept only because a handler sees it throw. A scope's guard is outside the `try`: only the root is read there. */
export function findSemanticOnlyCaughtInstructions(func: Pinned<HirFunction>, env: Pinned<Environment>): Pinned<Vec<boolean>> | null {
  const candidates = pinned(new Vec<u32>());
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    if (isCaught(block.terminal)) {
      for (const instruction of block.instructions.all()) {
        if (!valueMayThrow(func.instructions.room[instruction].value)) continue;
        candidates.push(instruction);
      }
    }
  }
  if (candidates.length === 0) return null;
  const state = pinned(findReferencedIdentifiers(func, env, false));
  const semanticOnly = pinned(vecOf(filled(func.instructions.length, false)));
  for (const instrId of candidates.all()) {
    const lvalue = func.instructions.room[instrId].lvalue.identifier;
    const next = !isIdOrNameUsed(state, env.identifiers.all(), lvalue);
    semanticOnly.room[instrId] = next;
  }
  return semanticOnly;
}

/** Rewrite a retained instruction (destructuring cleanup, StoreLocal -> DeclareLocal). */
function rewriteInstruction(instr: Pinned<Instruction>, state: Pinned<State>, env: Pinned<Environment>): void {
  const x = instr.value;
  if (x.kind === InstructionValueKind.Destructure) {
    const lvalue = x.lvalue;
    const pattern = lvalue.pattern;
    if (pattern.kind === PatternKind.Array) {
      const arr = pattern.value;
      // For arrays, replace unused items with holes, truncate trailing holes
      let lastEntryIndex: usize = 0;
      const end = arr.items.length;
      for (let i = 0; i < end; i++) {
        const item = arr.items.room[i];
        switch (item.kind) {
          case ArrayPatternElementKind.Place: {
            const p = item.value;
            if (!isIdOrNameUsed(state, env.identifiers.all(), p.identifier)) {
              arr.items.room[i] = { kind: ArrayPatternElementKind.Hole } as ArrayPatternElement;
            } else {
              lastEntryIndex = i;
            }
            break;
          }
          case ArrayPatternElementKind.Spread: {
            const s = item.value;
            if (!isIdOrNameUsed(state, env.identifiers.all(), s.place.identifier)) {
              arr.items.room[i] = { kind: ArrayPatternElementKind.Hole } as ArrayPatternElement;
            } else {
              lastEntryIndex = i;
            }
            break;
          }
          case ArrayPatternElementKind.Hole:
            break;
        }
      }
      arr.items.truncate(lastEntryIndex + 1);
      return;
    }
    const obj = pattern.value;
    // For objects, prune unused properties if rest element is unused or absent
    let nextProperties: Pinned<Vec<ObjectPropertyOrSpread>> | null = null;
    for (const prop of obj.properties.all()) {
      if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
        const p = prop.value;
        if (isIdOrNameUsed(state, env.identifiers.all(), p.place.identifier)) {
          if (nextProperties === null) nextProperties = astAllocVec<ObjectPropertyOrSpread>();
          nextProperties.push(cloneObjectPropertyOrSpread(prop));
        }
      } else {
        const s = prop.value;
        if (isIdOrNameUsed(state, env.identifiers.all(), s.place.identifier)) {
          // Rest element is used, can't prune anything
          nextProperties = null;
          break;
        }
      }
    }
    if (nextProperties !== null) {
      obj.properties.become(nextProperties);
      return;
    }
    return;
  }
  if (x.kind === InstructionValueKind.StoreLocal) {
    const lvalue = x.lvalue;
    const loc = x.loc;
    if (lvalue.kind !== InstructionKind.Reassign && !isIdUsed(state, lvalue.place.identifier)) {
      // This is a const/let declaration where the variable is accessed later,
      // but where the value is always overwritten before being read.
      // Rewrite to DeclareLocal so the initializer value can be DCE'd.
      const newLvalue = pinned(lvalue.clone());
      instr.value = { kind: InstructionValueKind.DeclareLocal, lvalue: newLvalue, loc } as InstructionValue;
    }
  }
}

/** Returns true if it is safe to prune an instruction with the given value. */
function pruneableValue(value: InstructionValue, state: Pinned<State>, env: Pinned<Environment>): boolean {
  let lvalue: Pinned<Place>;
  switch (value.kind) {
    case InstructionValueKind.DeclareLocal: {
      const lvalue = value.lvalue;
      // Declarations are pruneable only if the named variable is never read later
      return !isIdOrNameUsed(state, env.identifiers.all(), lvalue.place.identifier);
    }
    case InstructionValueKind.StoreLocal: {
      const lvalue = value.lvalue;
      // Reassignments can be pruned if the specific instance being assigned is never read
      if (lvalue.kind === InstructionKind.Reassign) return !isIdUsed(state, lvalue.place.identifier);
      // Declarations are pruneable only if the named variable is never read later
      return !isIdOrNameUsed(state, env.identifiers.all(), lvalue.place.identifier);
    }
    case InstructionValueKind.Destructure: {
      const lvalue = value.lvalue;
      let isIdOrNameUsedFlag: boolean = false;
      let isIdUsedFlag: boolean = false;
      const iterator = pinned(patternOperands(lvalue.pattern));
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        if (isIdUsed(state, place.identifier)) {
          isIdOrNameUsedFlag = true;
          isIdUsedFlag = true;
        } else if (isIdOrNameUsed(state, env.identifiers.all(), place.identifier)) {
          isIdOrNameUsedFlag = true;
        }
      }
      if (lvalue.kind === InstructionKind.Reassign) return !isIdUsedFlag;
      return !isIdOrNameUsedFlag;
    }
    case InstructionValueKind.PostfixUpdate:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.PrefixUpdate:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.Debugger:
      // explicitly retain debugger statements
      // Mutating instructions are not safe to prune
      // Potentially safe to prune, but we conservatively keep them
      // Iterator operations are always used downstream
      return false;
    case InstructionValueKind.CallExpression: {
      const callee = value.callee;
      if (env.outputMode === OutputMode.Ssr) {
        const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
        let result: HookKind | null | undefined;
        try {
          result = env.getHookKindForType(calleeTy);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        const hookKind = result !== undefined ? result : null;
        if (hookKind !== null) {
          if (hookKind === HookKind.UseState || hookKind === HookKind.UseReducer || hookKind === HookKind.UseRef) return true;
        }
      }
      return false;
    }
    case InstructionValueKind.MethodCall: {
      const property = value.property;
      if (env.outputMode === OutputMode.Ssr) {
        const calleeTy = env.types.room[env.identifiers.room[property.identifier].type_];
        let result: HookKind | null | undefined;
        try {
          result = env.getHookKindForType(calleeTy);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        const hookKind = result !== undefined ? result : null;
        if (hookKind !== null) {
          if (hookKind === HookKind.UseState || hookKind === HookKind.UseReducer || hookKind === HookKind.UseRef) return true;
        }
      }
      return false;
    }
    case InstructionValueKind.Await:
    case InstructionValueKind.ComputedDelete:
    case InstructionValueKind.ComputedStore:
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.PropertyStore:
    case InstructionValueKind.StoreGlobal:
    case InstructionValueKind.NewExpression:
    case InstructionValueKind.UnsupportedNode:
    case InstructionValueKind.TaggedTemplateExpression:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.NextPropertyOf:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.LoadContext:
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.StoreContext:
    case InstructionValueKind.StartMemoize:
    case InstructionValueKind.FinishMemoize:
      return false;
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.LoadGlobal:
    case InstructionValueKind.ArrayExpression:
    case InstructionValueKind.BinaryExpression:
    case InstructionValueKind.ComputedLoad:
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.FunctionExpression:
    case InstructionValueKind.LoadLocal:
    case InstructionValueKind.JsxExpression:
    case InstructionValueKind.JsxFragment:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.ObjectExpression:
    case InstructionValueKind.Primitive:
    case InstructionValueKind.PropertyLoad:
    case InstructionValueKind.TemplateLiteral:
    case InstructionValueKind.TypeCastExpression:
    case InstructionValueKind.UnaryExpression:
      // Definitely safe to prune since they are read-only
      return true;
  }
  // Updates are pruneable if the specific instance being assigned is never read
  return !isIdUsed(state, lvalue.identifier);
}

/** Check if the CFG has any back edges (indicating loops). */
function hasBackEdge(func: Pinned<HirFunction>): boolean {
  const visited = pinned(IdBitSet.default<BlockId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    for (const predId of block.preds.keys<true, Vec<true>, true>()) if (!visited.contains(predId)) return true;
    visited.insert(blockId);
  }
  return false;
}

// From src/react_compiler/optimization/dead_code_elimination.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
//
// Ported from TypeScript `src/Optimization/DeadCodeElimination.ts`.
// Caught throws: https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License).
