"use on demand";
"use among threads";
import { caught, unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import {
  type ArrayHashMap,
  arrayHashMapDiagnosticsSourceLocationCompilerErrorDetailAutoContextAstAllocDefault_Default,
} from "../../collections/array-hash-map.ts";
import {
  CompilerDiagnostic,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "../diagnostics/index.ts";
import { type BlockSet, computeUnconditionalBlocks } from "../hir/dominator.ts";
import { type Environment, isHookName } from "../hir/environment.ts";
import {
  type BasicBlock,
  type BlockId,
  type FunctionId,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type LValue,
  type LoweredFunction,
  type Place,
  PropertyLiteralKind,
  type Type,
  identifierNameValue,
  paramPatternPlace,
  placeOrSpreadPlace,
} from "../hir/index.ts";
import { HookKind } from "../hir/object-shape.ts";
import { operands, terminalOperands, valueLvalues } from "../hir/visitors.ts";
import {
  arrayHashMapEntriesInsert_DiagnosticsSourceLocationCompilerErrorDetail2,
  arrayHashMapPosition_DiagnosticsSourceLocationCompilerErrorDetail,
  indexMapContainsKey,
  indexMapGet_DiagnosticsSourceLocationCompilerErrorDetail,
  indexMapIntoIter,
  newIndexMap,
} from "../index.ts";

/** Value classification for hook validation. */
const enum Kind {
  Error,
  KnownHook,
  PotentialHook,
  Global,
  Local,
}

function valueKindsGet(self: Pinned<Vec<Kind | null>>, id: IdentifierId): Kind | null {
  return self.room[id];
}

function valueKindsInsert(self: Pinned<Vec<Kind | null>>, id: IdentifierId, kind: Kind): void {
  self.room[id] = kind;
}

function joinKinds(a: Kind, b: Kind): Kind {
  if (a === Kind.Error || b === Kind.Error) return Kind.Error;
  if ((a as Kind) === Kind.KnownHook || (b as Kind) === Kind.KnownHook) return Kind.KnownHook;
  if ((a as Kind) === Kind.PotentialHook || (b as Kind) === Kind.PotentialHook) return Kind.PotentialHook;
  if ((a as Kind) === Kind.Global || (b as Kind) === Kind.Global) return Kind.Global;
  return Kind.Local;
}

function getKindForPlace(place: Pinned<Place>, valueKinds: Pinned<Vec<Kind | null>>, identifiers: Lasting<Identifier[]>): Kind {
  const knownKind = valueKindsGet(valueKinds, place.identifier);
  const ident = identifiers[place.identifier];
  const name = ident.name;
  if (name !== null && isHookName(identifierNameValue(name))) return joinKinds(knownKind ?? Kind.Local, Kind.PotentialHook);
  return knownKind ?? Kind.Local;
}

function identIsHookName(identifierId: IdentifierId, identifiers: Lasting<Identifier[]>): boolean {
  const ident = identifiers[identifierId];
  const name = ident.name;
  if (name !== null) return isHookName(identifierNameValue(name));
  return false;
}

function getHookKindForId(
  identifierId: IdentifierId,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  env: Pinned<Environment>,
): HookKind | null {
  "use inline";
  const identifier = identifiers[identifierId];
  const ty = types[identifier.type_];
  return env.getHookKindForType(ty);
}

function visitPlace(
  place: Pinned<Place>,
  valueKinds: Pinned<Vec<Kind | null>>,
  errorsByLoc: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  env: Pinned<Environment>,
): void {
  "use inline";
  const kind = valueKindsGet(valueKinds, place.identifier);
  if (kind === Kind.KnownHook) recordInvalidHookUsageError(place, errorsByLoc, env);
}

function recordConditionalHookError(
  place: Pinned<Place>,
  valueKinds: Pinned<Vec<Kind | null>>,
  errorsByLoc: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  env: Pinned<Environment>,
): void {
  "use cold";
  valueKindsInsert(valueKinds, place.identifier, Kind.Error);
  const reason =
    "Hooks must always be called in a consistent order, and may not be called conditionally. See the Rules of Hooks (https://react.dev/warnings/invalid-hook-call-warning)";
  const loc = place.loc;
  if (loc !== null) {
    const previous = indexMapGet_DiagnosticsSourceLocationCompilerErrorDetail(errorsByLoc, loc);
    if (previous === null || previous.reason !== reason) {
      arrayHashMapEntriesInsert_DiagnosticsSourceLocationCompilerErrorDetail2(
        errorsByLoc,
        loc,
        new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, loc, /* suggestions */ null),
      );
    }
  } else {
    env.recordError(new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, /* loc */ null, /* suggestions */ null));
  }
}

function recordInvalidHookUsageError(
  place: Pinned<Place>,
  errorsByLoc: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  env: Pinned<Environment>,
): void {
  "use cold";
  const reason =
    "Hooks may not be referenced as normal values, they must be called. See https://react.dev/reference/rules/react-calls-components-and-hooks#never-pass-around-hooks-as-regular-values";
  const loc = place.loc;
  if (loc !== null) {
    if (!indexMapContainsKey(errorsByLoc, loc, arrayHashMapPosition_DiagnosticsSourceLocationCompilerErrorDetail)) {
      arrayHashMapEntriesInsert_DiagnosticsSourceLocationCompilerErrorDetail2(
        errorsByLoc,
        loc,
        new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, loc, /* suggestions */ null),
      );
    }
  } else {
    env.recordError(new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, /* loc */ null, /* suggestions */ null));
  }
}

function recordDynamicHookUsageError(
  place: Pinned<Place>,
  errorsByLoc: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  env: Pinned<Environment>,
): void {
  "use cold";
  const reason =
    "Hooks must be the same function on every render, but this value may change over time to a different function. See https://react.dev/reference/rules/react-calls-components-and-hooks#dont-dynamically-use-hooks";
  const loc = place.loc;
  if (loc !== null) {
    if (!indexMapContainsKey(errorsByLoc, loc, arrayHashMapPosition_DiagnosticsSourceLocationCompilerErrorDetail)) {
      arrayHashMapEntriesInsert_DiagnosticsSourceLocationCompilerErrorDetail2(
        errorsByLoc,
        loc,
        new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, loc, /* suggestions */ null),
      );
    }
  } else {
    env.recordError(new CompilerErrorDetail(ErrorCategory.Hooks, reason, /* description */ null, /* loc */ null, /* suggestions */ null));
  }
}

/**
 * The unconditional blocks of a function, computed for the first block asked for that is not the entry,
 * which is always one of them.
 */
export class UnconditionalBlocks implements Value {
  constructor(
    public func: Pinned<HirFunction>,
    readonly nextBlockId: u32,
    public blocks: BlockSet | null,
  ) {}

  static new(func: Pinned<HirFunction>, nextBlockId: u32): UnconditionalBlocks {
    return new UnconditionalBlocks(func, nextBlockId, null);
  }

  contains(this: Pinned<UnconditionalBlocks>, id: BlockId): boolean {
    if (id === this.func.body.entry) return true;
    const blocks2 = this.blocks;
    let blocks: BlockSet;
    if (blocks2 !== null) {
      blocks = blocks2;
    } else {
      this.blocks = computeUnconditionalBlocks(this.func, this.nextBlockId);
      blocks = this.blocks!;
    }
    return blocks.contains(id);
  }
}

/** Validates hooks usage rules for a function. */
export function validateHooksUsage(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const unconditionalBlocks = pinned(UnconditionalBlocks.new(func, env.nextBlockId()));
  const errorsByLoc = pinned(newIndexMap(arrayHashMapDiagnosticsSourceLocationCompilerErrorDetailAutoContextAstAllocDefault_Default));
  const valueKinds = pinned(vecOf(filled<Kind | null>(env.identifiers.length, null)));
  // Process params
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const kind = getKindForPlace(place, valueKinds, env.identifiers.all());
    valueKindsInsert(valueKinds, place.identifier, kind);
  }
  // Process blocks
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Process phis
    for (const phi of block.phis.all()) {
      let kind: Kind = identIsHookName(phi.place.identifier, env.identifiers.all()) ? Kind.PotentialHook : Kind.Local;
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const count = Math.min(keys.length, entriesValues.length);
      for (let i2 = 0; i2 < count; i2++) {
        const operand = entriesValues[i2];
        const operandKind = valueKindsGet(valueKinds, operand.identifier);
        if (operandKind !== null) kind = joinKinds(kind, operandKind);
      }
      valueKindsInsert(valueKinds, phi.place.identifier, kind);
    }
    // Process instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      let place: Pinned<Place>;
      let lvalue: Pinned<LValue>;
      let value: Pinned<Place>;
      let loweredFunc: LoweredFunction;
      arm3: {
        arm2: {
          switch (x.kind) {
            case InstructionValueKind.LoadGlobal:
              if (getHookKindForId(lvalueId, env.identifiers.all(), env.types.all(), env) !== null) {
                valueKindsInsert(valueKinds, lvalueId, Kind.KnownHook);
              } else {
                valueKindsInsert(valueKinds, lvalueId, Kind.Global);
              }
              continue;
            case InstructionValueKind.LoadContext:
              place = x.place;
              break;
            case InstructionValueKind.LoadLocal:
              place = x.place;
              break;
            case InstructionValueKind.StoreLocal: {
              const { lvalue: lvalue2, value: value2 } = x;
              lvalue = lvalue2;
              value = value2;
              break arm2;
            }
            case InstructionValueKind.StoreContext: {
              const { lvalue: lvalue2, value: value2 } = x;
              lvalue = lvalue2;
              value = value2;
              break arm2;
            }
            case InstructionValueKind.ComputedLoad: {
              const object = x.object;
              try {
                visitPlace(object, valueKinds, errorsByLoc, env);
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
              const kind = getKindForPlace(object, valueKinds, env.identifiers.all());
              const lvalueKind = getKindForPlace(instr.lvalue, valueKinds, env.identifiers.all());
              valueKindsInsert(valueKinds, lvalueId, joinKinds(lvalueKind, kind));
              continue;
            }
            case InstructionValueKind.PropertyLoad: {
              const { object, property } = x;
              const objectKind = getKindForPlace(object, valueKinds, env.identifiers.all());
              const isHookProperty = property.kind === PropertyLiteralKind.String && isHookName(property.value);
              let kind: Kind;
              switch (objectKind) {
                case Kind.Error:
                  kind = Kind.Error;
                  break;
                case Kind.KnownHook:
                  if (isHookProperty) kind = Kind.KnownHook;
                  else kind = Kind.Local;
                  break;
                case Kind.PotentialHook:
                  kind = Kind.PotentialHook;
                  break;
                case Kind.Global:
                  if (isHookProperty) kind = Kind.KnownHook;
                  else kind = Kind.Global;
                  break;
                default:
                  if (isHookProperty) kind = Kind.PotentialHook;
                  else kind = Kind.Local;
                  break;
              }
              valueKindsInsert(valueKinds, lvalueId, kind);
              continue;
            }
            case InstructionValueKind.CallExpression: {
              const { callee, args } = x;
              const calleeKind = getKindForPlace(callee, valueKinds, env.identifiers.all());
              const isHookCallee = calleeKind === Kind.KnownHook || (calleeKind as Kind) === Kind.PotentialHook;
              if (isHookCallee && !unconditionalBlocks.contains(block.id)) {
                try {
                  recordConditionalHookError(callee, valueKinds, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              } else if (calleeKind === Kind.PotentialHook) {
                try {
                  recordDynamicHookUsageError(callee, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              }
              // Visit all operands except callee
              for (const arg of args.all()) {
                const argPlace = placeOrSpreadPlace(arg);
                try {
                  visitPlace(argPlace, valueKinds, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              }
              continue;
            }
            case InstructionValueKind.MethodCall: {
              const { receiver, property, args } = x;
              const calleeKind = getKindForPlace(property, valueKinds, env.identifiers.all());
              const isHookCallee = calleeKind === Kind.KnownHook || calleeKind === Kind.PotentialHook;
              if (isHookCallee && !unconditionalBlocks.contains(block.id)) {
                // Visit receiver and args (not property)
                try {
                  recordConditionalHookError(property, valueKinds, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              } else if (calleeKind === Kind.PotentialHook) {
                try {
                  recordDynamicHookUsageError(property, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              }
              try {
                visitPlace(receiver, valueKinds, errorsByLoc, env);
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
              for (const arg of args.all()) {
                const argPlace = placeOrSpreadPlace(arg);
                try {
                  visitPlace(argPlace, valueKinds, errorsByLoc, env);
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              }
              continue;
            }
            case InstructionValueKind.Destructure: {
              const value = x.value;
              try {
                visitPlace(value, valueKinds, errorsByLoc, env);
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
              const objectKind = getKindForPlace(value, valueKinds, env.identifiers.all());
              const instrPlace = instr.lvalue;
              const isHookProperty = identIsHookName(instrPlace.identifier, env.identifiers.all());
              const kind2 = objectKind;
              let kind: Kind;
              switch (kind2) {
                case Kind.Error:
                  kind = Kind.Error;
                  break;
                case Kind.KnownHook:
                  kind = Kind.KnownHook;
                  break;
                case Kind.PotentialHook:
                  kind = Kind.PotentialHook;
                  break;
                case Kind.Global:
                  if (isHookProperty) kind = Kind.KnownHook;
                  else kind = Kind.Global;
                  break;
                default:
                  if (isHookProperty) kind = Kind.PotentialHook;
                  else kind = Kind.Local;
                  break;
              }
              valueKindsInsert(valueKinds, instrPlace.identifier, kind);
              const iterator = pinned(valueLvalues(instr.value));
              for (let iteratorPlace = iterator.next(); iteratorPlace !== null; iteratorPlace = iterator.next()) {
                // Process instr.lvalue and all pattern operands (matching TS eachInstructionLValue)
                const isHookProperty = identIsHookName(iteratorPlace.identifier, env.identifiers.all());
                let kind2: Kind;
                switch (objectKind) {
                  case Kind.Error:
                    kind2 = Kind.Error;
                    break;
                  case Kind.KnownHook:
                    kind2 = Kind.KnownHook;
                    break;
                  case Kind.PotentialHook:
                    kind2 = Kind.PotentialHook;
                    break;
                  case Kind.Global:
                    if (isHookProperty) kind2 = Kind.KnownHook;
                    else kind2 = Kind.Global;
                    break;
                  default:
                    if (isHookProperty) kind2 = Kind.PotentialHook;
                    else kind2 = Kind.Local;
                    break;
                }
                valueKindsInsert(valueKinds, iteratorPlace.identifier, kind2);
              }
              continue;
            }
            case InstructionValueKind.ObjectMethod:
              loweredFunc = x.loweredFunc;
              break arm3;
            case InstructionValueKind.FunctionExpression:
              loweredFunc = x.loweredFunc;
              break arm3;
            default: {
              try {
                visitAllOperands(instr.value, valueKinds, errorsByLoc, env);
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
              // Set kind for instr.lvalue
              const kind = getKindForPlace(instr.lvalue, valueKinds, env.identifiers.all());
              valueKindsInsert(valueKinds, lvalueId, kind);
              // Also set kind for value-level lvalues (e.g. DeclareLocal, PrefixUpdate, PostfixUpdate)
              const iterator = pinned(valueLvalues(instr.value));
              for (let iteratorPlace = iterator.next(); iteratorPlace !== null; iteratorPlace = iterator.next()) {
                const lvKind = getKindForPlace(iteratorPlace, valueKinds, env.identifiers.all());
                valueKindsInsert(valueKinds, iteratorPlace.identifier, lvKind);
              }
              continue;
            }
          }
          try {
            visitPlace(place, valueKinds, errorsByLoc, env);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          const kind = getKindForPlace(place, valueKinds, env.identifiers.all());
          valueKindsInsert(valueKinds, lvalueId, kind);
          continue;
        }
        try {
          visitPlace(value, valueKinds, errorsByLoc, env);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const kind = joinKinds(
          getKindForPlace(value, valueKinds, env.identifiers.all()),
          getKindForPlace(lvalue.place, valueKinds, env.identifiers.all()),
        );
        valueKindsInsert(valueKinds, lvalue.place.identifier, kind);
        valueKindsInsert(valueKinds, lvalueId, kind);
        continue;
      }
      const errors = pinned(new Vec<CompilerErrorDetail>());
      visitFunctionExpression(env, loweredFunc.func, errors);
      for (const error of errors.all()) {
        // For all other instructions: visit operands, set lvalue kinds
        // Matches TS which uses eachInstructionOperand + eachInstructionLValue
        try {
          env.recordError(error);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
      }
    }
    // Visit terminal operands
    const iterator = pinned(terminalOperands(block.terminal));
    for (let iteratorPlace = iterator.next(); iteratorPlace !== null; iteratorPlace = iterator.next()) {
      try {
        visitPlace(iteratorPlace, valueKinds, errorsByLoc, env);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
    }
  }
  // Record all accumulated errors (in insertion order, matching TS Map iteration)
  const iterator = pinned(
    indexMapIntoIter<SourceLocation, CompilerErrorDetail, ArrayHashMap<SourceLocation, CompilerErrorDetail>>(errorsByLoc),
  );
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const errorDetail = next[1];
    try {
      env.recordError(errorDetail);
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
  }
}

/**
 * Visit a function expression to check for hook calls inside it.
 * Processes instructions in order, visiting nested functions immediately
 * (before processing subsequent calls) to match TS error ordering.
 */
function visitFunctionExpression(env: Pinned<Environment>, funcId: FunctionId, errors: Pinned<Vec<CompilerErrorDetail>>): void {
  if (!env.hasStack()) return;
  const func = env.functions.room[funcId];
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.ObjectMethod || x.kind === InstructionValueKind.FunctionExpression) {
        visitFunctionExpression(env, x.loweredFunc.func, errors);
      } else if (x.kind === InstructionValueKind.CallExpression || x.kind === InstructionValueKind.MethodCall) {
        const callee =
          x.kind === InstructionValueKind.CallExpression
            ? x.callee
            : x.kind === InstructionValueKind.MethodCall
              ? x.property
              : unreachable();
        const hookKind = caught(() => env.getHookKindForId(callee.identifier), ThrownCompilerDiagnostic);
        if (!(hookKind instanceof ThrownCompilerDiagnostic) && hookKind !== null) {
          errors.push(hookInFunctionExpressionError(hookKind, callee.loc));
        }
      }
    }
  }
}

function hookInFunctionExpressionError(hookKind: HookKind, loc: SourceLocation | null): CompilerErrorDetail {
  "use cold";
  const description = `Cannot call ${hookKind === HookKind.Custom ? "hook" : hookKindDisplay(hookKind)} within a function expression`;
  return new CompilerErrorDetail(
    ErrorCategory.Hooks,
    /* reason */ "Hooks must be called at the top level in the body of a function component or custom hook, and may not be called within function expressions. See the Rules of Hooks (https://react.dev/warnings/invalid-hook-call-warning)",
    description,
    loc,
    /* suggestions */ null,
  );
}

function hookKindDisplay(kind: HookKind): string {
  switch (kind) {
    case HookKind.UseContext:
      return "useContext";
    case HookKind.UseState:
      return "useState";
    case HookKind.UseActionState:
      return "useActionState";
    case HookKind.UseReducer:
      return "useReducer";
    case HookKind.UseRef:
      return "useRef";
    case HookKind.UseEffect:
      return "useEffect";
    case HookKind.UseLayoutEffect:
      return "useLayoutEffect";
    case HookKind.UseInsertionEffect:
      return "useInsertionEffect";
    case HookKind.UseMemo:
      return "useMemo";
    case HookKind.UseCallback:
      return "useCallback";
    case HookKind.UseTransition:
      return "useTransition";
    case HookKind.UseImperativeHandle:
      return "useImperativeHandle";
    case HookKind.UseEffectEvent:
      return "useEffectEvent";
    case HookKind.UseOptimistic:
      return "useOptimistic";
    default:
      return "hook";
  }
}

/** Visit all operands of an instruction value that is not a function (generic fallback). */
function visitAllOperands(
  value: InstructionValue,
  valueKinds: Pinned<Vec<Kind | null>>,
  errorsByLoc: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  env: Pinned<Environment>,
): void {
  const iterator = pinned(operands(value, []));
  for (let place = iterator.next(); place !== null; place = iterator.next()) visitPlace(place, valueKinds, errorsByLoc, env);
}

// From src/react_compiler/validation/validate_hooks_usage.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
