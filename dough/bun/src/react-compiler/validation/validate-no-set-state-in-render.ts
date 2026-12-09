"use on demand";
"use among threads";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  invariant,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  InstructionValueKind,
  type LoweredFunction,
  type Type,
  isSetStateIdentifier,
} from "../hir/index.ts";
import { nestedTooDeeply, threadHasStack } from "../lowering/index.ts";
import { UnconditionalBlocks } from "./validate-hooks-usage.ts";

export function validateNoSetStateInRender(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const unconditionalSetStateFunctions = pinned(IdBitSet.default<IdentifierId>());
  const nextBlockId = env.nextBlockId();
  const diagnostics = pinned(
    validateImpl(
      func,
      env.identifiers.all(),
      env.types.all(),
      env.functions.all(),
      nextBlockId,
      env.config.enableUseKeyedState,
      unconditionalSetStateFunctions,
    ),
  );
  for (const diagnostic of diagnostics.all()) env.recordDiagnostic(diagnostic);
}

function validateImpl(
  func: Pinned<HirFunction>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
  nextBlockIdCounter: u32,
  enableUseKeyedState: boolean,
  unconditionalSetStateFunctions: Pinned<IdBitSet<IdentifierId>>,
): Records<CompilerDiagnostic> {
  if (!threadHasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const unconditionalBlocks = pinned(UnconditionalBlocks.new(func, nextBlockIdCounter));
  let activeManualMemoId: u32 | null = null;
  const errors = pinned(new Records<CompilerDiagnostic>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      let loweredFunc: LoweredFunction;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal:
          if (unconditionalSetStateFunctions.contains(x.place.identifier)) unconditionalSetStateFunctions.insert(instr.lvalue.identifier);
          continue;
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          if (unconditionalSetStateFunctions.contains(x.value.identifier)) {
            unconditionalSetStateFunctions.insert(lvalue.place.identifier);
            unconditionalSetStateFunctions.insert(instr.lvalue.identifier);
          }
          continue;
        }
        case InstructionValueKind.ObjectMethod:
          loweredFunc = x.loweredFunc;
          break;
        case InstructionValueKind.FunctionExpression:
          loweredFunc = x.loweredFunc;
          break;
        case InstructionValueKind.StartMemoize: {
          const manualMemoId = x.manualMemoId;
          invariant(activeManualMemoId === null, "Unexpected nested StartMemoize instructions");
          activeManualMemoId = manualMemoId;
          continue;
        }
        case InstructionValueKind.FinishMemoize: {
          const manualMemoId = x.manualMemoId;
          invariant(activeManualMemoId === manualMemoId, "Expected FinishMemoize to align with previous StartMemoize instruction");
          activeManualMemoId = null;
          continue;
        }
        case InstructionValueKind.CallExpression: {
          const callee = x.callee;
          if (isSetStateIdentifier(callee.identifier, identifiers, types) || unconditionalSetStateFunctions.contains(callee.identifier)) {
            if (activeManualMemoId !== null) errors.push(setStateInMemoDiag(callee.loc));
            else if (unconditionalBlocks.contains(block.id)) errors.push(setStateInRenderDiag(callee.loc, enableUseKeyedState));
          }
          continue;
        }
        default:
          continue;
      }
      const innerFunc = functions[loweredFunc.func];
      // Check if any operand references a setState.
      // For FunctionExpression/ObjectMethod, operands are the context captures.
      const hasSetStateOperand = innerFunc.context
        .all()
        .some(x => isSetStateIdentifier(x.identifier, identifiers, types) || unconditionalSetStateFunctions.contains(x.identifier));
      if (hasSetStateOperand) {
        const innerErrors = pinned(
          validateImpl(innerFunc, identifiers, types, functions, nextBlockIdCounter, enableUseKeyedState, unconditionalSetStateFunctions),
        );
        if (innerErrors.length !== 0) unconditionalSetStateFunctions.insert(instr.lvalue.identifier);
      }
    }
  }
  return errors.moved();
}

function setStateInMemoDiag(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.RenderSetState,
    "Calling setState from useMemo may trigger an infinite loop",
    "Each time the memo callback is evaluated it will change state. This can cause a memoization dependency to change, running the memo function again and causing an infinite loop. Instead of setting state in useMemo(), prefer deriving the value during render. (https://react.dev/reference/react/useState)",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Found setState() within useMemo()" });
}

function setStateInRenderDiag(loc: SourceLocation | null, enableUseKeyedState: boolean): CompilerDiagnostic {
  "use cold";
  //react.dev/reference/react/useState#storing-information-from-previous-renders\n\
  const description = enableUseKeyedState
    ? "Calling setState during render may trigger an infinite loop.\n* To reset state when other state/props change, use `const [state, setState] = useKeyedState(initialState, key)` to reset `state` when `key` changes.\n* To derive data from other state/props, compute the derived data during render without using state"
    : "Calling setState during render may trigger an infinite loop.\n* To reset state when other state/props change, store the previous value in state and update conditionally: https://react.dev/reference/react/useState#storing-information-from-previous-renders\n* To derive data from other state/props, compute the derived data during render without using state";
  return CompilerDiagnostic.new(ErrorCategory.RenderSetState, "Cannot call setState during render", description).withDetail({
    kind: CompilerDiagnosticDetailKind.Error,
    loc,
    message: "Found setState() in render",
  });
}

// From src/react_compiler/validation/validate_no_set_state_in_render.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
