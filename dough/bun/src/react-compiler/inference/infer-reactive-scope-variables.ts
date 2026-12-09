"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { CompilerDiagnostic, ErrorCategory, SourceLocation, ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type DeclarationId,
  type EvaluationOrder,
  type HirFunction,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type LValue,
  type Place,
  type ScopeId,
  evaluationOrderCmp,
  isPrimitiveType,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import { doesPatternContainSpreadElement, operands as hirVisitorsOperands, patternOperands } from "../hir/visitors.ts";
import { DisjointSet } from "../index.ts";

/**
 * Infer reactive scope variables for a function.
 *
 * For each mutable variable, infers a reactive scope which will construct that
 * variable. Variables that co-mutate are assigned to the same reactive scope.
 *
 * Corresponds to TS `inferReactiveScopeVariables(fn: HIRFunction): void`.
 */
export function inferReactiveScopeVariables(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Phase 1: find disjoint sets of co-mutating identifiers
  const scopeIdentifiers = pinned(findDisjointMutableValues(func, env));
  // Phase 2: assign scopes
  // Maps each group root identifier to the ScopeId assigned to that group.
  const scopes: Gc<Ref<Pinned<IdMap<IdentifierId, Pinned<ScopeState>, Records<ScopeState>>>>> = new Ref<
    Pinned<IdMap<IdentifierId, Pinned<ScopeState>, Records<ScopeState>>>
  >(IdMap.new_2());
  scopeIdentifiers.forEach((identifierId, groupId) => {
    const identRange = pinned(env.identifiers.room[identifierId].mutableRange.clone());
    const identLoc = env.identifiers.room[identifierId].loc;
    const state = scopes.value.entry(groupId).orInsertWith(() => {
      const scopeId = env.nextScopeId();
      // Initialize scope range from the first member
      const scope = env.scopes.room[scopeId];
      scope.range.become(identRange.clone());
      return new ScopeState(scopeId, identLoc);
    });
    // Update scope range
    const at = state.scopeId;
    const scope = env.scopes.room[at];
    // If this is not the first identifier (scope was already created), merge ranges
    if (scope.range.start !== identRange.start || scope.range.end !== identRange.end) {
      if (scope.range.start === 0) scope.range.start = identRange.start;
      else if (identRange.start !== 0) scope.range.start = Math.min(scope.range.start, identRange.start);
      scope.range.end = Math.max(scope.range.end, identRange.end);
    }
    // Merge location
    state.loc = mergeLocation(state.loc, identLoc);
    // Assign the scope to this identifier
    const scopeId = state.scopeId;
    env.identifiers.room[identifierId].scope = scopeId;
  });
  // Set loc on each scope
  for (const value of scopes.value.values.all()) {
  }
  // Update each identifier's mutable_range to match its scope's range
  scopeIdentifiers.forEach((identifierId, given) => {
    const ident = env.identifiers.room[identifierId];
    const scopeId = ident.scope;
    if (scopeId !== null) {
      ident.mutableRange.become(env.scopes.room[scopeId].range.clone());
      return;
    }
  });
  // Validate scope ranges
  let maxInstruction: EvaluationOrder = 0;
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      maxInstruction = Math.max(maxInstruction, instr.id);
    }
    maxInstruction = Math.max(maxInstruction, terminalEvaluationOrder(block.terminal));
  }
  for (const value of scopes.value.values.all()) {
    const scope = env.scopes.room[value.scopeId];
    if (scope.range.start === 0 || scope.range.end === 0 || maxInstruction === 0 || scope.range.end > (maxInstruction + 1) >>> 0)
      throw new ThrownCompilerDiagnostic(invalidScopeRangeErr(scope.id, scope.range.start, scope.range.end, (maxInstruction + 1) >>> 0));
  }
}

function invalidScopeRangeErr(scopeId: u32, start: u32, end: u32, max: u32): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.Invariant,
    `Invalid mutable range for scope: Scope @${scopeId} has range [${start}:${end}] but the valid range is [1:${max}]`,
    null,
  );
}

class ScopeState implements Value {
  constructor(
    public scopeId: ScopeId,
    public loc: SourceLocation | null,
  ) {}

  moved(): ScopeState {
    return new ScopeState(this.scopeId, this.loc);
  }

  become(this: Pinned<ScopeState>, other: ScopeState): void {
    this.scopeId = other.scopeId;
    this.loc = other.loc;
  }
}

/**
 * Merge two source locations, preferring non-None values.
 * Corresponds to TS `mergeLocation`.
 */
function mergeLocation(l: SourceLocation | null, r: SourceLocation | null): SourceLocation | null {
  if (l === null) return r;
  if (r === null) return l;
  if (!(l !== null && r !== null)) unreachable();
  const a = l.start;
  const b = r.start;
  const a2 = l.end;
  const b2 = r.end;
  return new SourceLocation(
    a !== null && b !== null ? Math.min(a, b) : (a ?? b),
    a2 !== null && b2 !== null ? Math.max(a2, b2) : (a2 ?? b2),
  );
}

/** Check if an instruction may allocate. Corresponds to TS `mayAllocate`. */
function mayAllocate(value: InstructionValue, lvalueTypeIsPrimitive: boolean): boolean {
  switch (value.kind) {
    case InstructionValueKind.Destructure:
      return doesPatternContainSpreadElement(value.lvalue.pattern);
    case InstructionValueKind.PostfixUpdate:
    case InstructionValueKind.PrefixUpdate:
    case InstructionValueKind.Await:
    case InstructionValueKind.DeclareLocal:
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.StoreLocal:
    case InstructionValueKind.LoadGlobal:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.TypeCastExpression:
    case InstructionValueKind.LoadLocal:
    case InstructionValueKind.LoadContext:
    case InstructionValueKind.StoreContext:
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.ComputedLoad:
    case InstructionValueKind.ComputedDelete:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.TemplateLiteral:
    case InstructionValueKind.Primitive:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.NextPropertyOf:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.StartMemoize:
    case InstructionValueKind.FinishMemoize:
    case InstructionValueKind.UnaryExpression:
    case InstructionValueKind.BinaryExpression:
    case InstructionValueKind.PropertyLoad:
    case InstructionValueKind.StoreGlobal:
      return false;
    case InstructionValueKind.TaggedTemplateExpression:
    case InstructionValueKind.CallExpression:
    case InstructionValueKind.MethodCall:
      return !lvalueTypeIsPrimitive;
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.PropertyStore:
    case InstructionValueKind.ComputedStore:
    case InstructionValueKind.ArrayExpression:
    case InstructionValueKind.JsxExpression:
    case InstructionValueKind.JsxFragment:
    case InstructionValueKind.NewExpression:
    case InstructionValueKind.ObjectExpression:
    case InstructionValueKind.UnsupportedNode:
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.FunctionExpression:
      return true;
  }
}

/**
 * Find disjoint sets of co-mutating identifier IDs.
 *
 * Corresponds to TS `findDisjointMutableValues(fn: HIRFunction): DisjointSet<Identifier>`.
 */
export function findDisjointMutableValues(func: Pinned<HirFunction>, env: Pinned<Environment>): DisjointSet<IdentifierId> {
  const scopeIdentifiers = pinned(DisjointSet.new());
  const declarations: Gc<Ref<Pinned<IdMap<DeclarationId, IdentifierId>>>> = new Ref<Pinned<IdMap<DeclarationId, IdentifierId>>>(
    IdMap.new(),
  );
  const enableForest = env.config.enableForest;
  const operands = pinned(new Vec<u32>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Handle phi nodes
    for (const phi of block.phis.all()) {
      const phiId = phi.place.identifier;
      const phiRange = env.identifiers.room[phiId].mutableRange;
      const phiDeclId = env.identifiers.room[phiId].declarationId;
      const firstInstrId =
        block.instructions.length > 0 ? func.instructions.room[block.instructions.room[0]].id : terminalEvaluationOrder(block.terminal);
      const isPhiMutatedAfterCreation = (phiRange.start + 1) >>> 0 !== phiRange.end && evaluationOrderCmp(phiRange.end, firstInstrId) > 0;
      // A phi operand defined at or after the phi's block is a loop
      // back-edge: the variable is reassigned within the loop (eg a
      // counter `a++` or `a = a + 1`). The reassignment must count as
      // the loop's scope reassigning the variable, so union the phi
      // with its operands and declaration. Otherwise the variable's
      // pre-loop value would become a dependency of the scope even
      // though the scope changes the value as it executes, making the
      // scope's dependencies unstable (the cached dependency would be
      // the post-loop value, which can never match the pre-loop value
      // compared at the top of the scope).
      let isLoopCarriedReassignment = !isPhiMutatedAfterCreation;
      if (isLoopCarriedReassignment) {
        const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count = Math.min(keys.length, entriesValues.length);
        isLoopCarriedReassignment = anyFrom(
          0,
          count,
          i2 => evaluationOrderCmp(env.identifiers.room[entriesValues[i2].identifier].mutableRange.start, firstInstrId) >= 0,
        );
      }
      if (isPhiMutatedAfterCreation || isLoopCarriedReassignment) {
        operands.length = 0;
        operands.push(phiId);
        const declId = declarations.value.get(phiDeclId);
        if (declId !== null) operands.push(declId);
        const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count = Math.min(keys.length, entriesValues.length);
        for (let i2 = 0; i2 < count; i2++) {
          const phiOperand = entriesValues[i2];
          operands.push(phiOperand.identifier);
        }
        scopeIdentifiers.union(operands.all());
      } else if (enableForest) {
        const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count = Math.min(keys.length, entriesValues.length);
        for (let i2 = 0; i2 < count; i2++) {
          const phiOperand = entriesValues[i2];
          scopeIdentifiers.union([phiId, phiOperand.identifier]);
        }
      }
    }
    // Handle instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      operands.length = 0;
      const lvalueId = instr.lvalue.identifier;
      const lvalueRange = env.identifiers.room[lvalueId].mutableRange;
      const lvalueType = env.types.room[env.identifiers.room[lvalueId].type_];
      const lvalueTypeIsPrimitive = isPrimitiveType(lvalueType);
      if (lvalueRange.end > (lvalueRange.start + 1) >>> 0 || mayAllocate(instr.value, lvalueTypeIsPrimitive)) operands.push(lvalueId);
      const x = instr.value;
      matched: {
        let lvalue: Pinned<LValue>;
        let lvalue2: Pinned<LValue>;
        let value: Pinned<Place>;
        arm2: {
          switch (x.kind) {
            case InstructionValueKind.DeclareLocal:
              lvalue = x.lvalue;
              break;
            case InstructionValueKind.DeclareContext:
              lvalue = x.lvalue;
              break;
            case InstructionValueKind.StoreLocal: {
              const { lvalue, value: value2 } = x;
              lvalue2 = lvalue;
              value = value2;
              break arm2;
            }
            case InstructionValueKind.StoreContext: {
              const { lvalue, value: value2 } = x;
              lvalue2 = lvalue;
              value = value2;
              break arm2;
            }
            case InstructionValueKind.Destructure: {
              const { lvalue, value } = x;
              const iterator = pinned(patternOperands(lvalue.pattern));
              for (let op = iterator.next(); op !== null; op = iterator.next()) {
                const placeId = op.identifier;
                const declId = env.identifiers.room[placeId].declarationId;
                const self = declarations.value.entry(declId);
                const at = self.at;
                let at2: usize;
                if (at !== null) {
                  at2 = at;
                } else {
                  self.map.values.push(placeId);
                  at2 = self.map.index.push(self.key);
                }
                const placeRange = env.identifiers.room[placeId].mutableRange;
                if (placeRange.end > (placeRange.start + 1) >>> 0) operands.push(placeId);
              }
              const valueRange = env.identifiers.room[value.identifier].mutableRange;
              if (valueRange.contains(instr.id) && valueRange.start > 0) operands.push(value.identifier);
              break matched;
            }
            case InstructionValueKind.MethodCall: {
              const property = x.property;
              // For MethodCall: include all mutable operands plus the computed property
              const iterator = pinned(hirVisitorsOperands(instr.value, env.functions.all()));
              for (let op = iterator.next(); op !== null; op = iterator.next()) {
                const opRange = env.identifiers.room[op.identifier].mutableRange;
                if (opRange.contains(instr.id) && opRange.start > 0) operands.push(op.identifier);
              }
              // Ensure method property is in the same scope as the call
              operands.push(property.identifier);
              break matched;
            }
            default: {
              // For all other instructions: include mutable operands
              const iterator = pinned(hirVisitorsOperands(instr.value, env.functions.all()));
              for (let op = iterator.next(); op !== null; op = iterator.next()) {
                const opRange = env.identifiers.room[op.identifier].mutableRange;
                if (opRange.contains(instr.id) && opRange.start > 0) operands.push(op.identifier);
              }
              break matched;
            }
          }
          const placeId = lvalue.place.identifier;
          const declId = env.identifiers.room[placeId].declarationId;
          const self = declarations.value.entry(declId);
          const at = self.at;
          let at2: usize;
          if (at !== null) {
            at2 = at;
          } else {
            self.map.values.push(placeId);
            at2 = self.map.index.push(self.key);
          }
          break matched;
        }
        const placeId = lvalue2.place.identifier;
        const declId = env.identifiers.room[placeId].declarationId;
        const self = declarations.value.entry(declId);
        const at = self.at;
        let at2: usize;
        if (at !== null) {
          at2 = at;
        } else {
          self.map.values.push(placeId);
          at2 = self.map.index.push(self.key);
        }
        const placeRange = env.identifiers.room[placeId].mutableRange;
        if (placeRange.end > (placeRange.start + 1) >>> 0) operands.push(placeId);
        const valueRange = env.identifiers.room[value.identifier].mutableRange;
        if (valueRange.contains(instr.id) && valueRange.start > 0) operands.push(value.identifier);
      }
      if (operands.length !== 0) scopeIdentifiers.union(operands.all());
    }
  }
  return scopeIdentifiers.moved();
}

// From src/react_compiler/inference/infer_reactive_scope_variables.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
