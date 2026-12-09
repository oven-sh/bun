"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../model/std/collections/hash/set.ts";
import { CompilerErrorDetail, ErrorCategory, type SourceLocation } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  ArrayElementKind,
  type BasicBlock,
  type BlockId,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  OfBlockId,
  OfIdentifierId,
  type Place,
  PlaceOrSpreadKind,
  TerminalKind,
  type Type,
  isSetStateType,
  isUseEffectHookType,
  placeOrSpreadPlace,
} from "../hir/index.ts";

/** Records errors directly on the Environment (matching TS `env.recordError()` behavior). */
export function validateNoDerivedComputationsInEffects(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Phase 1: Collect effect call sites (func_id + resolved deps).
  // Done with only immutable borrows of env fields.
  const { identifiers: ids, types: tys } = env;
  const all = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let found: boolean = false;
  for (const item of all) {
    const all2 = item.instructions.all();
    let holds: boolean = false;
    for (const item of all2) {
      const x = func.instructions.room[item].value;
      if (x.kind === InstructionValueKind.CallExpression || x.kind === InstructionValueKind.MethodCall) {
        const callee =
          x.kind === InstructionValueKind.CallExpression
            ? x.callee
            : x.kind === InstructionValueKind.MethodCall
              ? x.property
              : unreachable();
        // All that is collected is read at such a call.
        if (x.args.length === 2 && isUseEffectHookType(tys.room[ids.room[callee.identifier].type_])) {
          holds = true;
          break;
        }
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (!found) return;
  const candidateDeps = pinned(IdMap.new<Pinned<Vec<IdentifierId>>>());
  const functionsMap = pinned(IdMap.new<u32>());
  const localsMap = pinned(IdMap.new<u32>());
  const result = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const iid of block.instructions.all()) {
      const instr = func.instructions.room[iid];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal: {
          const place = x.place;
          localsMap.insert(instr.lvalue.identifier, place.identifier);
          break;
        }
        case InstructionValueKind.ArrayExpression: {
          const elements = x.elements;
          const arrayElements = elements.all();
          const elemIds = pinned(new Vec<u32>());
          for (const arrayElement of arrayElements) {
            const identifierId = arrayElement.kind === ArrayElementKind.Place ? arrayElement.value.identifier : null;
            if (identifierId === null) continue;
            elemIds.push(identifierId);
          }
          if (elemIds.length === elements.length) candidateDeps.insertIdentifierId(instr.lvalue.identifier, elemIds);
          break;
        }
        case InstructionValueKind.FunctionExpression: {
          const loweredFunc = x.loweredFunc;
          functionsMap.insert(instr.lvalue.identifier, loweredFunc.func);
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee, args } = x;
          const calleeTy = tys.room[ids.room[callee.identifier].type_];
          if (isUseEffectHookType(calleeTy) && args.length === 2) {
            const x = args.room[0];
            const argsX = args.room[1];
            if (x.kind === PlaceOrSpreadKind.Place && argsX.kind === PlaceOrSpreadKind.Place) {
              const arg = x.value;
              const argsXArg = argsX.value;
              const funcId = functionsMap.get(arg.identifier);
              const depElements = candidateDeps.get(argsXArg.identifier);
              if (funcId !== null && depElements !== null) {
                if (depElements.length !== 0) {
                  const elemIds = mappedList<u32, u32>(depElements.all(), item => localsMap.get(item) ?? item);
                  result.push([funcId, elemIds]);
                }
              }
            }
          }
          break;
        }
        case InstructionValueKind.MethodCall: {
          const { property, args } = x;
          const calleeTy = tys.room[ids.room[property.identifier].type_];
          if (isUseEffectHookType(calleeTy) && args.length === 2) {
            const x = args.room[0];
            const argsX = args.room[1];
            if (x.kind === PlaceOrSpreadKind.Place && argsX.kind === PlaceOrSpreadKind.Place) {
              const arg = x.value;
              const argsXArg = argsX.value;
              const funcId = functionsMap.get(arg.identifier);
              const depElements = candidateDeps.get(argsXArg.identifier);
              if (funcId !== null && depElements !== null) {
                if (depElements.length !== 0) {
                  const elemIds = mappedList<u32, u32>(depElements.all(), item => localsMap.get(item) ?? item);
                  result.push([funcId, elemIds]);
                }
              }
            }
          }
          break;
        }
      }
    }
  }
  // Phase 2: Validate each collected effect and record error details.
  // Uses ErrorDetail (flat loc format) to match TS behavior where
  // env.recordError(new CompilerErrorDetail({...})) is used.
  const all2 = result.all();
  for (const [funcId, resolvedDeps] of all2) {
    const details = pinned(validateEffect(env.functions.room[funcId], resolvedDeps.all(), env.identifiers.all(), env.types.all()));
    for (const detail of details.all()) env.recordError(detail);
  }
}

function validateEffect(
  effectFunc: Pinned<HirFunction>,
  effectDeps: Lasting<IdentifierId[]>,
  ids: Lasting<Identifier[]>,
  tys: Lasting<Type[]>,
): Vec<CompilerErrorDetail> {
  // Check that the effect function only captures effect deps and setState
  for (const item of effectFunc.context.all()) {
    const ctxTy = tys[ids[item.identifier].type_];
    if (isSetStateType(ctxTy)) continue;
    if (effectDeps.some(x => x === item.identifier)) continue;
    return new Vec<CompilerErrorDetail>();
  }
  // Check that all effect deps are actually used in the function
  for (const dep of effectDeps) if (!effectFunc.context.all().some(x => x.identifier === dep)) return new Vec<CompilerErrorDetail>();
  const seenBlocks = pinned(HashSet.default2<BlockId, typeof OfBlockId>(OfBlockId));
  const depValues = pinned(HashMap.default2<IdentifierId, Pinned<Vec<IdentifierId>>, typeof OfIdentifierId>(OfIdentifierId));
  for (const dep of effectDeps) depValues.insert_4<Pinned<Vec<IdentifierId>>>(dep, vecOf<u32>([dep]));
  const setStateLocs = pinned(new Vec<SourceLocation>());
  const keys = effectFunc.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = effectFunc.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const pred of block.preds.keys<true, Vec<true>, true>()) {
      if (!seenBlocks.has(pred)) return new Vec<CompilerErrorDetail>();
    }
    for (const phi of block.phis.all()) {
      const aggregate = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
      for (const item of phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>()) {
        const deps = depValues.lookUp(item.identifier);
        if (deps !== undefined) {
          for (const d of deps.all()) aggregate.insert(d);
        }
      }
      if (aggregate.all.length !== 0) {
        const identifier = phi.place.identifier;
        reversePart(aggregate.all.room, 0, aggregate.all.length);
        const iterator: Pinned<IntoIter<IdentifierId>> = new IntoIter<IdentifierId>(aggregate.all.moved());
        const vec = pinned(new Vec<u32>());
        while (iterator.reversed.length > 0) {
          const next = iterator.reversed.pop();
          vec.push(next);
        }
        depValues.insert_4<Pinned<Vec<IdentifierId>>>(identifier, vec);
      }
    }
    for (const iid of block.instructions.all()) {
      const instr = effectFunc.instructions.room[iid];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.Primitive:
        case InstructionValueKind.JSXText:
        case InstructionValueKind.LoadGlobal:
          break;
        case InstructionValueKind.LoadLocal: {
          const place = x.place;
          const deps = depValues.lookUp(place.identifier);
          if (deps !== undefined) {
            depValues.insert_4<Pinned<Vec<IdentifierId>>>(instr.lvalue.identifier, deps.clone());
          }
          break;
        }
        case InstructionValueKind.ComputedLoad:
        case InstructionValueKind.PropertyLoad:
        case InstructionValueKind.BinaryExpression:
        case InstructionValueKind.TemplateLiteral:
        case InstructionValueKind.CallExpression:
        case InstructionValueKind.MethodCall: {
          const aggregate = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
          for (const operand of valueOperands(instr.value).all()) {
            const deps = depValues.lookUp(operand);
            if (deps !== undefined) {
              for (const d of deps.all()) aggregate.insert(d);
            }
          }
          if (aggregate.all.length !== 0) {
            const identifier = instr.lvalue.identifier;
            reversePart(aggregate.all.room, 0, aggregate.all.length);
            const iterator: Pinned<IntoIter<IdentifierId>> = new IntoIter<IdentifierId>(aggregate.all.moved());
            const vec = pinned(new Vec<u32>());
            while (iterator.reversed.length > 0) {
              const next = iterator.reversed.pop();
              vec.push(next);
            }
            depValues.insert_4<Pinned<Vec<IdentifierId>>>(identifier, vec);
          }
          const x = instr.value;
          if (x.kind === InstructionValueKind.CallExpression) {
            const { callee, args } = x;
            const calleeTy = tys[ids[callee.identifier].type_];
            if (isSetStateType(calleeTy) && args.length === 1) {
              const x = args.room[0];
              if (x.kind === PlaceOrSpreadKind.Place) {
                const arg = x.value;
                const deps = depValues.lookUp(arg.identifier);
                if (deps !== undefined) {
                  const all = deps.all();
                  const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
                  for (const value of all) set.insert(value);
                  if (set.all.length === effectDeps.length) {
                    const loc = callee.loc;
                    if (loc !== null) setStateLocs.push(loc);
                  } else {
                    return new Vec<CompilerErrorDetail>();
                  }
                } else {
                  return new Vec<CompilerErrorDetail>();
                }
              }
            }
          }
          break;
        }
        default:
          return new Vec<CompilerErrorDetail>();
      }
    }
    const terminal = block.terminal;
    matched: {
      let value: Pinned<Place>;
      let test: Pinned<Place>;
      arm2: {
        switch (terminal.kind) {
          case TerminalKind.Return:
            value = terminal.value;
            break;
          case TerminalKind.Throw:
            value = terminal.value;
            break;
          case TerminalKind.If:
            test = terminal.test;
            break arm2;
          case TerminalKind.Branch:
            test = terminal.test;
            break arm2;
          case TerminalKind.Switch: {
            const test = terminal.test;
            if (depValues.has(test.identifier)) return new Vec<CompilerErrorDetail>();
            break matched;
          }
          default:
            break matched;
        }
        const value2 = value;
        if (depValues.has(value2.identifier)) return new Vec<CompilerErrorDetail>();
        break matched;
      }
      const test2 = test;
      if (depValues.has(test2.identifier)) return new Vec<CompilerErrorDetail>();
    }
    seenBlocks.insert(block.id);
  }
  const sourceLocations = setStateLocs.all();
  const list = mappedList<SourceLocation, CompilerErrorDetail>(
    sourceLocations,
    item =>
      new CompilerErrorDetail(
        ErrorCategory.EffectDerivationsOfState,
        /* reason */ "Values derived from props and state should be calculated during render, not in an effect. (https://react.dev/learn/you-might-not-need-an-effect#updating-state-based-on-props-or-state)",
        /* description */ null,
        /* loc */ item,
        /* suggestions */ null,
      ),
  );
  return list.moved();
}

/**
 * Collects operand IdentifierIds for a subset of instruction variants used
 * by `validateEffect`.
 *
 * NOTE: This intentionally does NOT use the canonical `eachInstructionValueOperand`
 * because: (1) `validateEffect` only matches specific variants
 * (ComputedLoad, PropertyLoad, BinaryExpression, TemplateLiteral, CallExpression,
 * MethodCall), so FunctionExpression/ObjectMethod context handling is unnecessary;
 * and (2) the caller does not have access to `env` which the canonical function requires
 * for resolving function expression context captures.
 */
function valueOperands(value: InstructionValue): Vec<IdentifierId> {
  switch (value.kind) {
    case InstructionValueKind.ComputedLoad: {
      const { object, property } = value;
      return vecOf<u32>([object.identifier, property.identifier]);
    }
    case InstructionValueKind.PropertyLoad:
      return vecOf<u32>([value.object.identifier]);
    case InstructionValueKind.BinaryExpression: {
      const { left, right } = value;
      return vecOf<u32>([left.identifier, right.identifier]);
    }
    case InstructionValueKind.TemplateLiteral: {
      const all = value.subexprs.all();
      const vec = pinned(new Vec<u32>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item.identifier);
      return vec.moved();
    }
    case InstructionValueKind.CallExpression: {
      const { callee, args } = value;
      const opIds = pinned(vecOf<u32>([callee.identifier]));
      for (const a of args.all()) opIds.push(placeOrSpreadPlace(a).identifier);
      return opIds.moved();
    }
    case InstructionValueKind.MethodCall: {
      const { receiver, property, args } = value;
      const opIds = pinned(vecOf<u32>([receiver.identifier, property.identifier]));
      for (const a of args.all()) opIds.push(placeOrSpreadPlace(a).identifier);
      return opIds.moved();
    }
    default:
      return new Vec<u32>();
  }
}

// From src/react_compiler/validation/validate_no_derived_computations_in_effects.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
