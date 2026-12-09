"use on demand";
"use among threads";
import { type Bytes, isAsciiUpper, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { CallKind } from "../../ast/e.ts";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type SourceLocation, ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  ArrayPatternElementKind,
  type BasicBlock,
  type HirFunction,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  JsxAttributeKind,
  JsxTagKind,
  LValue,
  OfIdentifierId,
  PatternKind,
  type Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  PrimitiveValueKind,
  instructionValueLoc,
  isArrayType,
  isPlainObjectType,
  isPrimitiveType,
  isSetStateType,
  isStartTransitionType,
} from "../hir/index.ts";
import { HookKind } from "../hir/object-shape.ts";
import { operands, terminalOperands } from "../hir/visitors.ts";

/**
 * Optimizes a function for SSR by inlining state hooks, removing effects,
 * removing event handlers, and stripping known event handler / ref JSX props.
 *
 * Corresponds to TS `optimizeForSSR(fn: HIRFunction): void`.
 */
export function optimizeForSsr(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Phase 1: Identify useState/useReducer calls that can be safely inlined.
  //
  // For useState(initialValue) where initialValue is primitive/object/array,
  // store a LoadLocal of the initial value.
  //
  // For useReducer(reducer, initialArg) store a LoadLocal of initialArg.
  // For useReducer(reducer, initialArg, init) store a CallExpression of init(initialArg).
  //
  // Any use of the hook return other than the expected destructuring pattern
  // prevents inlining (we delete from inlined_state if we see the identifier used
  // as an operand elsewhere).
  const inlinedState = pinned(HashMap.default2<IdentifierId, InlinedStateReplacement, typeof OfIdentifierId>(OfIdentifierId));
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.Destructure) {
        const { value, lvalue } = x;
        if (inlinedState.has(env.identifiers.room[value.identifier].id)) {
          const pattern = lvalue.pattern;
          if (pattern.kind === PatternKind.Array) {
            const arr = pattern.value;
            if (arr.items.length !== 0) {
              // Allow destructuring of inlined states
              if (arr.items.room[0].kind === ArrayPatternElementKind.Place) continue;
            }
          }
        }
      } else if (x.kind === InstructionValueKind.MethodCall || x.kind === InstructionValueKind.CallExpression) {
        const property =
          x.kind === InstructionValueKind.MethodCall
            ? x.property
            : x.kind === InstructionValueKind.CallExpression
              ? x.callee
              : unreachable();
        const args = x.args;
        // Determine callee based on instruction kind
        const calleeId = property.identifier;
        const hookKind = getHookKind(env, calleeId);
        if (hookKind !== null && hookKind === HookKind.UseReducer) {
          if (args.length === 2) {
            const x = args.room[0];
            const argsX = args.room[1];
            if (x.kind === PlaceOrSpreadKind.Place && argsX.kind === PlaceOrSpreadKind.Place) {
              const arg = argsX.value;
              const lvalueId = env.identifiers.room[instr.lvalue.identifier].id;
              inlinedState.insert(lvalueId, { kind: InlinedStateReplacementKind.LoadLocal, place: pinned(arg.clone()), loc: arg.loc });
            }
          } else if (args.length === 3) {
            const x = args.room[0];
            const argsX = args.room[1];
            const x2 = args.room[2];
            if (x.kind === PlaceOrSpreadKind.Place && argsX.kind === PlaceOrSpreadKind.Place && x2.kind === PlaceOrSpreadKind.Place) {
              const arg = argsX.value;
              const initializer = x2.value;
              const lvalueId = env.identifiers.room[instr.lvalue.identifier].id;
              const callLoc = instructionValueLoc(instr.value);
              inlinedState.insert(lvalueId, {
                kind: InlinedStateReplacementKind.CallExpression,
                callee: pinned(initializer.clone()),
                arg: pinned(arg.clone()),
                loc: callLoc,
              });
            }
          }
        } else if (hookKind !== null && hookKind === HookKind.UseState) {
          if (args.length === 1) {
            const x = args.room[0];
            if (x.kind === PlaceOrSpreadKind.Place) {
              const arg = x.value;
              const argType = env.types.room[env.identifiers.room[arg.identifier].type_];
              if (isPrimitiveType(argType) || isPlainObjectType(argType) || isArrayType(argType)) {
                const lvalueId = env.identifiers.room[instr.lvalue.identifier].id;
                inlinedState.insert(lvalueId, { kind: InlinedStateReplacementKind.LoadLocal, place: pinned(arg.clone()), loc: arg.loc });
              }
            }
          }
        }
      }
      // Any use of useState/useReducer return besides destructuring prevents inlining
      if (inlinedState.rows.keys.length !== 0) {
        const iterator = pinned(operands(instr.value, env.functions.all()));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
          const id = env.identifiers.room[operand.identifier].id;
          const i = inlinedState.find(id);
          if (i !== null) inlinedState.rows.remove_3<InlinedStateReplacement, Vec<InlinedStateReplacement>, InlinedStateReplacement>(i);
        }
      }
    }
    if (inlinedState.rows.keys.length !== 0) {
      const iterator = pinned(terminalOperands(block.terminal));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        const id = env.identifiers.room[operand.identifier].id;
        const i = inlinedState.find(id);
        if (i !== null) inlinedState.rows.remove_3<InlinedStateReplacement, Vec<InlinedStateReplacement>, InlinedStateReplacement>(i);
      }
    }
  }
  // Phase 2: Apply transformations
  //
  // - Replace FunctionExpression with Primitive(undefined) if it calls setState/startTransition
  // - Remove known event handler props and ref props from builtin JSX tags
  // - Replace Destructure of inlined state with StoreLocal
  // - Replace useEffectEvent(fn) with LoadLocal(fn)
  // - Replace useEffect/useLayoutEffect/useInsertionEffect with Primitive(undefined)
  // - Replace useState/useReducer with their inlined replacement
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const funcEntriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count2 = Math.min(keys.length, funcEntriesValues.length);
  for (let i = 0; i < count2; i++) {
    const block = funcEntriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      let property: Pinned<Place>;
      let args: Pinned<Vec<PlaceOrSpread>>;
      let loc: SourceLocation | null;
      switch (x.kind) {
        case InstructionValueKind.FunctionExpression: {
          const { loweredFunc, loc: loc2 } = x;
          const innerFunc = env.functions.room[loweredFunc.func];
          if (hasKnownNonRenderCall(innerFunc, env)) {
            instr.value = {
              kind: InstructionValueKind.Primitive,
              value: { kind: PrimitiveValueKind.Undefined },
              loc: loc2,
            } as InstructionValue;
          }
          continue;
        }
        case InstructionValueKind.JsxExpression: {
          const tag = x.tag;
          if (tag.kind === JsxTagKind.Builtin) {
            const builtin = tag.value;
            // Only optimize non-custom-element builtin tags
            if (!containsChar(builtin.name, ch("-"))) {
              const tagName = builtin.name;
              // Retain only props that are not known event handlers and not "ref"
              const x = instr.value;
              if (x.kind === InstructionValueKind.JsxExpression) {
                x.props.retain(prop => {
                  if (prop.kind === JsxAttributeKind.SpreadAttribute) return true;
                  const name = prop.name;
                  return !isKnownEventHandler(tagName, name) && !storeStrEq_267(name, letters("ref"));
                });
              }
            }
          }
          continue;
        }
        case InstructionValueKind.Destructure: {
          const { value, lvalue, loc: loc2 } = x;
          const valueId = env.identifiers.room[value.identifier].id;
          if (inlinedState.has(valueId)) {
            // Invariant: destructuring pattern must be ArrayPattern with at least one Identifier item
            const pattern = lvalue.pattern;
            if (pattern.kind === PatternKind.Array) {
              const arr = pattern.value;
              if (arr.items.length !== 0) {
                const x = arr.items.room[0];
                if (x.kind === ArrayPatternElementKind.Place) {
                  const firstPlace = x.value;
                  const kind = lvalue.kind;
                  const store: InstructionValue = {
                    kind: InstructionValueKind.StoreLocal,
                    lvalue: new LValue(firstPlace.clone(), kind),
                    value: pinned(value.clone()),
                    typeAnnotation: null,
                    loc: loc2,
                  };
                  instr.value = store;
                }
              }
            }
          }
          continue;
        }
        case InstructionValueKind.MethodCall: {
          const { property: property2, args: args2, loc: loc2 } = x;
          property = property2;
          args = args2;
          loc = loc2;
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee: property2, args: args2, loc: loc2 } = x;
          property = property2;
          args = args2;
          loc = loc2;
          break;
        }
        default:
          continue;
      }
      const calleeId = property.identifier;
      const hookKind = getHookKind(env, calleeId);
      if (hookKind !== null && hookKind === HookKind.UseEffectEvent) {
        if (args.length === 1) {
          const x = args.room[0] as PlaceOrSpread;
          if (x.kind === PlaceOrSpreadKind.Place) {
            const arg = x.value;
            instr.value = { kind: InstructionValueKind.LoadLocal, place: pinned(arg.clone()), loc } as InstructionValue;
          }
        }
      } else if (
        hookKind !== null &&
        (hookKind === HookKind.UseEffect || hookKind === HookKind.UseLayoutEffect || hookKind === HookKind.UseInsertionEffect)
      ) {
        instr.value = { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Undefined }, loc } as InstructionValue;
      } else if (hookKind !== null && (hookKind === HookKind.UseReducer || hookKind === HookKind.UseState)) {
        const lvalueId = env.identifiers.room[instr.lvalue.identifier].id;
        const replacement = inlinedState.lookUp(lvalueId);
        if (replacement !== undefined) {
          let instructionValue: InstructionValue;
          if (replacement.kind === InlinedStateReplacementKind.LoadLocal) {
            const { place, loc: loc2 } = replacement;
            instructionValue = { kind: InstructionValueKind.LoadLocal, place: pinned(place.clone()), loc: loc2 };
          } else {
            const { callee, arg, loc: loc2 } = replacement;
            const x = pinned(callee.clone());
            const v = pinned(astAllocVec<PlaceOrSpread>());
            v.push({ kind: PlaceOrSpreadKind.Place, value: pinned(arg.clone()) });
            instructionValue = { kind: InstructionValueKind.CallExpression, callee: x, args: v, bunKind: CallKind.Plain, loc: loc2 };
          }
          instr.value = instructionValue as InstructionValue;
        }
      }
    }
  }
}

/** Replacement values for inlined useState/useReducer calls. */
const enum InlinedStateReplacementKind {
  /** Replace with `LoadLocal { place }` — used for useState and useReducer(reducer, initialArg) */
  LoadLocal,
  /** Replace with `CallExpression { callee, args: [arg] }` — used for useReducer(reducer, initialArg, init) */
  CallExpression,
}
type InlinedStateReplacement =
  | { readonly kind: InlinedStateReplacementKind.LoadLocal; readonly place: Pinned<Place>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InlinedStateReplacementKind.CallExpression;
      readonly callee: Pinned<Place>;
      readonly arg: Pinned<Place>;
      readonly loc: SourceLocation | null;
    };

/**
 * Returns true if the function body contains a call to setState or startTransition.
 * This identifies functions that are event handlers and can be replaced with undefined
 * during SSR.
 *
 * Corresponds to TS `hasKnownNonRenderCall(fn: HIRFunction): boolean`.
 */
function hasKnownNonRenderCall(func: Pinned<HirFunction>, env: Pinned<Environment>): boolean {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.CallExpression) {
        const callee = x.callee;
        const calleeType = env.types.room[env.identifiers.room[callee.identifier].type_];
        if (isSetStateType(calleeType) || isStartTransitionType(calleeType)) return true;
      }
    }
  }
  return false;
}

/** Returns true if the prop name matches the known event handler pattern `on[A-Z]`. */
function isKnownEventHandler(tag: Bytes, prop: Bytes): boolean {
  "use inline";
  if (prop.length < 3) return false;
  if (!startsWithText(prop, "on")) return false;
  return isAsciiUpper(prop[2]);
}

/** Get the hook kind for an identifier, if its type represents a hook. */
function getHookKind(env: Pinned<Environment>, identifierId: IdentifierId): HookKind | null {
  let result: HookKind | null | undefined;
  try {
    result = env.getHookKindForId(identifierId);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    result = undefined;
  }
  const hookKind = result !== undefined ? result : null;
  return hookKind;
}

// From src/react_compiler/optimization/optimize_for_ssr.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
