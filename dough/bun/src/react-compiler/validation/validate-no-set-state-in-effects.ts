"use on demand";
"use among threads";
import { charIn } from "../../../rust/buf.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Records } from "../../../rust/records.ts";
import { isAlphanumericChar } from "../../../rust/texts.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { ownPosition } from "../../common/traits.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  ErrorCategory,
  type SourceLocation,
} from "../diagnostics/index.ts";
import { computePostDominatorTree, postDominatorFrontiers } from "../hir/dominator.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  IdentifierNameKind,
  type Instruction,
  InstructionValueKind,
  type Place,
  PlaceOrSpreadKind,
  PropertyLiteralKind,
  type Terminal,
  TerminalKind,
  type Type,
  isRefValueType,
  isSetStateIdentifier,
  isUseEffectEventType,
  isUseEffectHookType,
  isUseInsertionEffectHookType,
  isUseLayoutEffectHookType,
  isUseRefType,
} from "../hir/index.ts";
import { operands, terminalOperands, valueLvalues } from "../hir/visitors.ts";
import { indexMapGet } from "../index.ts";

export function validateNoSetStateInEffects(func: Pinned<HirFunction>, env: Pinned<Environment>): CompilerError {
  const { identifiers, types, functions } = env;
  const { enableVerboseNoSetStateInEffect: enableVerbose, enableAllowSetStateFromRefsInEffects: enableAllowSetStateFromRefs } = env.config;
  // Map from IdentifierId to the Place where the setState originated
  const setStateFunctions = pinned(IdMap.new<SetStateInfo>());
  const errors = pinned(CompilerError.new());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal: {
          const info = setStateFunctions.get(x.place.identifier);
          if (info !== null) setStateFunctions.insert(instr.lvalue.identifier, info);
          break;
        }
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const info = setStateFunctions.get(x.value.identifier);
          if (info !== null) {
            setStateFunctions.insert(lvalue.place.identifier, info);
            setStateFunctions.insert(instr.lvalue.identifier, info);
          }
          break;
        }
        case InstructionValueKind.FunctionExpression: {
          const loweredFunc = x.loweredFunc;
          // Check if any context capture references a setState
          const innerFunc = functions.room[loweredFunc.func];
          const hasSetStateOperand = innerFunc.context
            .all()
            .some(x => isSetStateIdentifier(x.identifier, identifiers.all(), types.all()) || setStateFunctions.containsKey(x.identifier));
          if (hasSetStateOperand) {
            const code = env.code;
            const callee = getSetStateCall(
              innerFunc,
              setStateFunctions,
              identifiers.all(),
              types.all(),
              functions.all(),
              enableAllowSetStateFromRefs,
              env.nextBlockIdCounter,
              code !== null ? (isUtf8(code) ? latin1(code) : null) : null,
            );
            if (callee !== null) setStateFunctions.insert(instr.lvalue.identifier, callee);
          }
          break;
        }
        case InstructionValueKind.MethodCall: {
          const { property, args } = x;
          const propType = types.room[identifiers.room[property.identifier].type_];
          if (isUseEffectEventType(propType)) {
            if (args.length > 0) {
              const firstArg = args.room[0];
              if (firstArg.kind === PlaceOrSpreadKind.Place) {
                const argPlace = firstArg.value;
                const info = setStateFunctions.get(argPlace.identifier);
                if (info !== null) setStateFunctions.insert(instr.lvalue.identifier, info);
              }
            }
          } else if (isUseEffectHookType(propType) || isUseLayoutEffectHookType(propType) || isUseInsertionEffectHookType(propType)) {
            if (args.length > 0) {
              const firstArg = args.room[0];
              if (firstArg.kind === PlaceOrSpreadKind.Place) {
                const argPlace = firstArg.value;
                const info = setStateFunctions.get(argPlace.identifier);
                if (info !== null) pushError(errors, info, enableVerbose);
              }
            }
          }
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee, args } = x;
          const calleeType = types.room[identifiers.room[callee.identifier].type_];
          if (isUseEffectEventType(calleeType)) {
            if (args.length > 0) {
              const firstArg = args.room[0];
              if (firstArg.kind === PlaceOrSpreadKind.Place) {
                const argPlace = firstArg.value;
                const info = setStateFunctions.get(argPlace.identifier);
                if (info !== null) setStateFunctions.insert(instr.lvalue.identifier, info);
              }
            }
          } else if (isUseEffectHookType(calleeType) || isUseLayoutEffectHookType(calleeType) || isUseInsertionEffectHookType(calleeType)) {
            if (args.length > 0) {
              const firstArg = args.room[0];
              if (firstArg.kind === PlaceOrSpreadKind.Place) {
                const argPlace = firstArg.value;
                const info = setStateFunctions.get(argPlace.identifier);
                if (info !== null) pushError(errors, info, enableVerbose);
              }
            }
          }
          break;
        }
      }
    }
  }
  return errors.moved();
}

class SetStateInfo implements Value {
  constructor(readonly loc: SourceLocation | null) {}
}

/**
 * Get the user-visible name for an identifier, matching Babel's
 * loc.identifierName behavior. First checks the identifier's own name,
 * then falls back to extracting the name from the source code at the
 * given source location (the callee's loc). This handles SSA identifiers
 * whose names were lost during compiler passes.
 */
function getIdentifierNameWithLoc(
  id: IdentifierId,
  identifiers: Lasting<Identifier[]>,
  loc: SourceLocation | null,
  sourceCode: string | null,
): string | null {
  const ident = identifiers[id];
  const name = ident.name;
  if (name !== null && name.kind === IdentifierNameKind.Named) {
    const name2 = name.value;
    return asUtf8(name2);
  }
  // Fall back to extracting from source code
  if (loc !== null && sourceCode !== null) {
    const startIdx = loc.start;
    if (startIdx === null) return null;
    const endIdx = loc.end;
    if (endIdx === null) return null;
    if (startIdx < sourceCode.length && endIdx <= sourceCode.length && startIdx < endIdx) {
      const slice = sourceCode.slice(startIdx, endIdx);
      if (slice !== "") {
        let found: boolean = true;
        for (let next: usize = 0; next < slice.length;) {
          const char = charIn(slice, next);
          next = next + char[1];
          const c = char[0];
          if (!(isAlphanumericChar(c) || c === ch("_") || c === ch("$"))) {
            found = false;
            break;
          }
        }
        if (found) return slice;
      }
    }
  }
  return null;
}

function pushError(errors: Pinned<CompilerError>, info: SetStateInfo, enableVerbose: boolean): void {
  if (enableVerbose) {
    //react.dev/learn/you-might-not-need-an-effect".to_string(),
    //react.dev/learn/you-might-not-need-an-effect)".to_string(),
    errors.pushDiagnostic(
      CompilerDiagnostic.new(
        ErrorCategory.EffectSetState,
        "Calling setState synchronously within an effect can trigger cascading renders",
        "Effects are intended to synchronize state between React and external systems. Calling setState synchronously causes cascading renders that hurt performance.\n\nThis pattern may indicate one of several issues:\n\n**1. Non-local derived data**: If the value being set could be computed from props/state but requires data from a parent component, consider restructuring state ownership so the derivation can happen during render in the component that owns the relevant state.\n\n**2. Derived event pattern**: If you're detecting when a prop changes (e.g., `isPlaying` transitioning from false to true), this often indicates the parent should provide an event callback (like `onPlay`) instead of just the current state. Request access to the original event.\n\n**3. Force update / external sync**: If you're forcing a re-render to sync with an external data source (mutable values outside React), use `useSyncExternalStore` to properly subscribe to external state changes.\n\nSee: https://react.dev/learn/you-might-not-need-an-effect",
      ).withDetail({
        kind: CompilerDiagnosticDetailKind.Error,
        loc: info.loc,
        message: "Avoid calling setState() directly within an effect",
      }),
    );
    return;
  }
  errors.pushDiagnostic(
    CompilerDiagnostic.new(
      ErrorCategory.EffectSetState,
      "Calling setState synchronously within an effect can trigger cascading renders",
      "Effects are intended to synchronize state between React and external systems such as manually updating the DOM, state management libraries, or other platform APIs. In general, the body of an effect should do one or both of the following:\n* Update external systems with the latest state from React.\n* Subscribe for updates from some external system, calling setState in a callback function when external state changes.\n\nCalling setState synchronously within an effect body causes cascading renders that can hurt performance, and is not recommended. (https://react.dev/learn/you-might-not-need-an-effect)",
    ).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: info.loc,
      message: "Avoid calling setState() directly within an effect",
    }),
  );
}

function isDerivedFromRef(
  id: IdentifierId,
  refDerivedValues: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): boolean {
  if (refDerivedValues.contains(id)) return true;
  const ident = identifiers[id];
  const ty = types[ident.type_];
  return isUseRefType(ty) || isRefValueType(ty);
}

/** Whether the terminal branches on a ref-derived value. */
function testsRefDerivedValue(
  terminal: Terminal,
  refDerivedValues: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): boolean {
  if (!(terminal.kind === TerminalKind.If || terminal.kind === TerminalKind.Branch || terminal.kind === TerminalKind.Switch)) return false;
  const iterator = pinned(terminalOperands(terminal));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isDerivedFromRef(next.identifier, refDerivedValues, identifiers, types)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Finds the blocks that are "control-dominated" by a ref-derived condition.
 * A block is ref-controlled if its post-dominator
 * frontier contains a block whose terminal tests a ref-derived value.
 */
function findRefControlledBlocks(
  func: Pinned<HirFunction>,
  nextBlockIdCounter: u32,
  refDerivedValues: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): IdBitSet<BlockId> {
  const controlled = pinned(IdBitSet.default<BlockId>());
  const all = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const isAnyTested = all.some(x => testsRefDerivedValue(x.terminal, refDerivedValues, identifiers, types));
  if (!isAnyTested) return controlled.moved();
  const postDominators = computePostDominatorTree(func, nextBlockIdCounter, false);
  const frontiers = postDominatorFrontiers(func, postDominators);
  for (const blockId of func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const blockIds = frontiers.get(blockId);
    const all: Lasting<Lasting<u32[]>[]> = blockIds !== null ? [blockIds] : [];
    let found: boolean = false;
    outer2: for (const part of all) {
      for (const item of part) {
        const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          item,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!;
        if (testsRefDerivedValue(block.terminal, refDerivedValues, identifiers, types)) {
          found = true;
          break outer2;
        }
      }
    }
    if (found) controlled.insert(blockId);
  }
  return controlled.moved();
}

/** What an instruction with a ref-derived operand makes ref-derived, and `.current` of a ref. */
function trackRefDerivedValues(
  instr: Pinned<Instruction>,
  refDerivedValues: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
): void {
  const iterator = pinned(operands(instr.value, functions));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isDerivedFromRef(next.identifier, refDerivedValues, identifiers, types)) {
      found = true;
      break;
    }
  }
  if (found) {
    refDerivedValues.insert(instr.lvalue.identifier);
    // For Destructure, also mark all pattern places as ref-derived.
    // For StoreLocal, propagate to the local variable
    const x = instr.value;
    if (x.kind === InstructionValueKind.Destructure || x.kind === InstructionValueKind.StoreLocal) {
      const iterator = pinned(valueLvalues(instr.value));
      for (let next = iterator.next(); next !== null; next = iterator.next()) refDerivedValues.insert(next.identifier);
    }
  }
  // Special case: PropertyLoad of .current on ref/refValue
  const x = instr.value;
  if (x.kind === InstructionValueKind.PropertyLoad) {
    const { object, property } = x;
    if (property.kind === PropertyLiteralKind.String && storeStrEq_267(property.value, letters("current"))) {
      const objIdent = identifiers[object.identifier];
      const objTy = types[objIdent.type_];
      if (isUseRefType(objTy) || isRefValueType(objTy)) refDerivedValues.insert(instr.lvalue.identifier);
    }
  }
}

/**
 * Checks inner function body for direct setState calls. Returns the callee Place info
 * if a setState call is found in the function body.
 * Tracks ref-derived values to allow setState when the value being set comes from a ref.
 */
function getSetStateCall(
  func: Pinned<HirFunction>,
  setStateFunctions: Pinned<IdMap<IdentifierId, SetStateInfo>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
  enableAllowSetStateFromRefs: boolean,
  nextBlockIdCounter: u32,
  sourceCode: string | null,
): SetStateInfo | null {
  const refDerivedValues = pinned(IdBitSet.default<IdentifierId>());
  // First pass: collect ref-derived values (needed before building control dominator checker)
  // We do a pre-pass to seed ref_derived_values so the control dominator checker has them.
  if (enableAllowSetStateFromRefs) {
    const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(all.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const block = entriesValues[i];
      for (const phi of block.phis.all()) {
        const isPhiDerived = phi.operands
          .entriesValues<Pinned<Place>, Records<Place>, Place>()
          .some(x => isDerivedFromRef(x.identifier, refDerivedValues, identifiers, types));
        if (isPhiDerived) refDerivedValues.insert(phi.place.identifier);
      }
      for (const instrId of block.instructions.all()) {
        trackRefDerivedValues(func.instructions.room[instrId], refDerivedValues, identifiers, types, functions);
      }
    }
  }
  // Build control dominator checker after collecting ref-derived values
  const refControlledBlocks = enableAllowSetStateFromRefs
    ? pinned(findRefControlledBlocks(func, nextBlockIdCounter, refDerivedValues, identifiers, types))
    : pinned(IdBitSet.default<BlockId>());
  // Reset and redo: second pass with control dominator info available
  refDerivedValues.clear();
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Track ref-derived values through phis
    if (enableAllowSetStateFromRefs) {
      for (const phi of block.phis.all()) {
        if (isDerivedFromRef(phi.place.identifier, refDerivedValues, identifiers, types)) continue;
        const isPhiDerived = phi.operands
          .entriesValues<Pinned<Place>, Records<Place>, Place>()
          .some(x => isDerivedFromRef(x.identifier, refDerivedValues, identifiers, types));
        if (isPhiDerived) {
          refDerivedValues.insert(phi.place.identifier);
        } else {
          // Fallback: check if any predecessor block is ref-controlled
          let found: boolean = false;
          for (const pred of phi.operands.keys<Pinned<Place>, Records<Place>, Place>()) {
            // Check if the current block is controlled by a ref-derived condition
            if (refControlledBlocks.contains(pred)) {
              refDerivedValues.insert(phi.place.identifier);
              found = true;
              break;
            }
          }
          if (found) continue;
        }
      }
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      // Track ref-derived values through instructions
      if (enableAllowSetStateFromRefs) trackRefDerivedValues(instr, refDerivedValues, identifiers, types, functions);
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal: {
          const info = setStateFunctions.get(x.place.identifier);
          if (info !== null) setStateFunctions.insert(instr.lvalue.identifier, info);
          break;
        }
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const info = setStateFunctions.get(x.value.identifier);
          if (info !== null) {
            setStateFunctions.insert(lvalue.place.identifier, info);
            setStateFunctions.insert(instr.lvalue.identifier, info);
          }
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee, args } = x;
          if (isSetStateIdentifier(callee.identifier, identifiers, types) || setStateFunctions.containsKey(callee.identifier)) {
            if (enableAllowSetStateFromRefs) {
              // Check if the first argument is ref-derived
              if (args.length > 0) {
                const firstArg = args.room[0];
                if (firstArg.kind === PlaceOrSpreadKind.Place) {
                  const argPlace = firstArg.value;
                  if (isDerivedFromRef(argPlace.identifier, refDerivedValues, identifiers, types)) return null;
                }
              }
              if (refControlledBlocks.contains(block.id)) continue;
            }
            // Get the user-visible identifier name, matching Babel's
            // loc.identifierName behavior. Uses declaration_id to find
            // the original named identifier when SSA creates unnamed copies.
            getIdentifierNameWithLoc(callee.identifier, identifiers, callee.loc, sourceCode);
            return new SetStateInfo(callee.loc);
          }
          break;
        }
      }
    }
  }
  // Allow setState when value is derived from ref
  return null;
}

// From src/react_compiler/validation/validate_no_set_state_in_effects.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
