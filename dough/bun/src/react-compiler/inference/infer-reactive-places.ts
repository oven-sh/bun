"use on demand";
"use among threads";
import { Ref, orderOf } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { int } from "dough";
import { ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import { computePostDominatorTree, postDominatorFrontiers } from "../hir/dominator.ts";
import type { Environment } from "../hir/environment.ts";
import { type IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  Effect,
  type FunctionId,
  type HirFunction,
  type IdentifierId,
  type Instruction,
  type InstructionValue,
  InstructionValueKind,
  type LValue,
  type ParamPattern,
  type Pattern,
  type Place,
  type Terminal,
  TerminalKind,
  type Type,
  TypeCase,
  isUseOperatorType,
  paramPatternPlace,
  paramPatternPlaceMut,
  withLvalueOfInstructionValue,
} from "../hir/index.ts";
import { HookKind } from "../hir/object-shape.ts";
import {
  forEachInstructionValueOperandMut,
  forEachPatternOperandMut,
  forEachTerminalOperandMut,
  lvalues,
  operands,
} from "../hir/visitors.ts";
import { type DisjointSet, indexMapGet } from "../index.ts";
import { findDisjointMutableValues } from "./infer-reactive-scope-variables.ts";

/**
 * Infer which places in a function are reactive.
 *
 * Corresponds to TS `inferReactivePlaces(fn: HIRFunction): void`.
 */
export function inferReactivePlaces(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const aliasedIdentifiers = pinned(findDisjointMutableValues(func, env));
  const identifierCount = env.identifiers.length;
  const reactiveMap = pinned(ReactivityMap.new(aliasedIdentifiers, identifierCount));
  const stableSidemap = pinned(StableSidemap.new(identifierCount));
  // Mark all function parameters as reactive
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    reactiveMap.markReactive(place.identifier);
  }
  // Compute control dominators
  const postDominators = computePostDominatorTree(func, env.nextBlockId(), false);
  // The post-dominator frontier (and thus the set of control-test identifiers
  // per block) is a function of the CFG only, so compute it once here instead
  // of inside the fixpoint loop.
  const frontiers = postDominatorFrontiers(func, postDominators);
  const controlTests = ControlTests.new(env.nextBlockIdCounter);
  for (const blockId of func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const tests = controlTests.tests;
    const start = tests.length;
    const blockIds = frontiers.get(blockId);
    const all: Lasting<Lasting<u32[]>[]> = blockIds !== null ? [blockIds] : [];
    for (const part of all) {
      for (const frontierBlockId of part) {
        const controlBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          frontierBlockId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!;
        const terminal = controlBlock.terminal;
        if (terminal.kind === TerminalKind.If || terminal.kind === TerminalKind.Branch) {
          tests.push(terminal.test.identifier);
        } else if (terminal.kind === TerminalKind.Switch) {
          const { test, cases } = terminal;
          tests.push(test.identifier);
          for (const case2 of cases.all()) {
            const caseTest = case2.test;
            if (caseTest !== null) tests.push(caseTest.identifier);
          }
        }
      }
    }
    controlTests.ofBlock.room[blockId] = [start, tests.length];
  }
  // Fixpoint iteration — compute reactive set
  let isSettled: boolean = false;
  for (;;) {
    reactiveMap.startRound();
    stableSidemap.startRound();
    const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(keys.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const blockId = keys[i];
      const block = entriesValues[i];
      const hasReactiveControl = controlTests.anyIsReactive(blockId, reactiveMap);
      // Process phi nodes
      for (const phi of block.phis.all()) {
        if (reactiveMap.isReactive(phi.place.identifier)) continue;
        let isPhiReactive: boolean = false;
        for (const item of phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>()) {
          if (reactiveMap.isReactive(item.identifier)) {
            isPhiReactive = true;
            break;
          }
        }
        if (isPhiReactive) {
          reactiveMap.markReactive(phi.place.identifier);
        } else {
          const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
          const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
          const count = Math.min(keys.length, entriesValues.length);
          for (let i2 = 0; i2 < count; i2++) {
            const pred = keys[i2];
            if (controlTests.anyIsReactive(pred, reactiveMap)) {
              reactiveMap.markReactive(phi.place.identifier);
              break;
            }
          }
        }
      }
      // Process instructions
      for (const instrId of block.instructions.all()) {
        const instr = func.instructions.room[instrId];
        // Handle stable identifier sources
        stableSidemap.handleInstruction(instr, env);
        const value = instr.value;
        // Check if any operand is reactive
        let hasReactiveInput: boolean = false;
        const iterator = pinned(operands(value, env.functions.all()));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
          const reactive = reactiveMap.isReactive(operand.identifier);
          hasReactiveInput = hasReactiveInput || reactive;
        }
        // Hooks and `use` operator are sources of reactivity
        switch (value.kind) {
          case InstructionValueKind.CallExpression: {
            const callee = value.callee;
            const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
            if (getHookKindForType(env, calleeTy) !== null || isUseOperatorType(calleeTy)) hasReactiveInput = true;
            break;
          }
          case InstructionValueKind.TaggedTemplateExpression:
            if (env.config.taggedTemplatesAreAlwaysCalled) {
              hasReactiveInput = true;
              break;
            }
            break;
          case InstructionValueKind.MethodCall: {
            const property = value.property;
            const propertyTy = env.types.room[env.identifiers.room[property.identifier].type_];
            if (getHookKindForType(env, propertyTy) !== null || isUseOperatorType(propertyTy)) hasReactiveInput = true;
            break;
          }
        }
        if (hasReactiveInput) {
          // Mark lvalues reactive (unless stable)
          const iterator = pinned(lvalues(instr));
          for (let opPlace = iterator.next(); opPlace !== null; opPlace = iterator.next()) {
            if (stableSidemap.read(opPlace.identifier) ?? false) continue;
            reactiveMap.markReactive(opPlace.identifier);
          }
        }
        if (hasReactiveInput || hasReactiveControl) {
          // Mark mutable operands reactive
          const iterator = pinned(operands(value, env.functions.all()));
          for (let opPlace = iterator.next(); opPlace !== null; opPlace = iterator.next()) {
            switch (opPlace.effect) {
              case Effect.Capture:
              case Effect.Store:
              case Effect.ConditionallyMutate:
              case Effect.ConditionallyMutateIterator:
              case Effect.Mutate: {
                const opRange = env.identifiers.room[opPlace.identifier].mutableRange;
                if (opRange.contains(instr.id)) reactiveMap.markReactive(opPlace.identifier);
                break;
              }
              case Effect.Freeze:
              case Effect.Read:
                break;
              default: {
                // no-op
                const loc = opPlace.loc;
                const x = loc !== null ? `Some(${displayed(loc)})` : "None";
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant("Unexpected unknown effect", x, null)));
              }
            }
          }
        }
      }
    }
    const hadChanges = reactiveMap.snapshot();
    if (!hadChanges || isSettled) break;
    // A round that has changed nothing after it had read it reads the same again, and so
    // writes the same again.
    isSettled = !reactiveMap.hasChangedWhatWasRead && stableSidemap.changed !== Changed.WhatWasRead;
    if (isSettled) break;
  }
  // Now apply reactive flags by replaying the traversal pattern.
  applyReactiveFlagsReplay(func, env, reactiveMap.reactiveIds().all(), stableSidemap);
}

class ReactivityMap implements Value {
  constructor(
    public hasChanges: boolean,
    public hasChangedWhatWasRead: boolean,
    public round: u32,
    /** Indexed by `IdentifierId.0`: `REACTIVE`, or the last round that has found it not to be. */
    readonly reactive: Inline<Pinned<Vec<u32>>>,
    /** Indexed by `IdentifierId.0`: what `aliasedIdentifiers` finds, or the identifier itself. */
    readonly canonical: Inline<Pinned<Vec<IdentifierId>>>,
  ) {}

  static new(aliasedIdentifiers: Pinned<DisjointSet<IdentifierId>>, identifierCount: usize): ReactivityMap {
    const end = identifierCount >>> 0;
    const canonical = pinned(new Vec<u32>());
    canonical.reserve(end);
    for (let item = 0; item < end; item++) canonical.push(item);
    aliasedIdentifiers.forEach((id, group) => {
      canonical.room[id] = group;
    });
    return new ReactivityMap(
      /* hasChanges */ false,
      /* hasChangedWhatWasRead */ false,
      /* round */ 0,
      /* reactive */ vecOf<u32>(filled<u32>(identifierCount, 0)),
      canonical.moved(),
    );
  }

  startRound(this: Pinned<ReactivityMap>): void {
    "use inline";
    this.round = (this.round + 1) >>> 0;
    this.hasChangedWhatWasRead = false;
  }

  withCanonical(this: Pinned<ReactivityMap>, id: IdentifierId): IdentifierId {
    "use inline";
    const canonical = this.canonical.room[id];
    return canonical;
  }

  isReactive(this: Pinned<ReactivityMap>, id: IdentifierId): boolean {
    "use inline";
    const canonical = this.withCanonical(id);
    if (this.reactive.room[canonical] === REACTIVE) return true;
    this.reactive.room[canonical] = this.round;
    return false;
  }

  markReactive(this: Pinned<ReactivityMap>, id: IdentifierId): void {
    "use inline";
    const canonical = this.withCanonical(id);
    if (this.reactive.room[canonical] !== REACTIVE) {
      this.hasChangedWhatWasRead ||= this.reactive.room[canonical] === this.round;
      this.reactive.room[canonical] = REACTIVE;
      this.hasChanges = true;
    }
  }

  /** Reset change tracking, returns true if there were changes. */
  snapshot(this: Pinned<ReactivityMap>): boolean {
    "use inline";
    const hadChanges = this.hasChanges;
    this.hasChanges = false;
    return hadChanges;
  }

  /** `isReactive` of each identifier, indexed by `IdentifierId.0`. */
  reactiveIds(this: Pinned<ReactivityMap>): Vec<boolean> {
    return mappedList<u32, boolean>(this.canonical.all(), item => this.reactive.room[item] === REACTIVE).moved();
  }
}

const REACTIVE: u32 = 0xffffffff;

class StableSidemap implements Value {
  constructor(
    /** Dense map indexed by `IdentifierId.0`. `null` = not tracked. */
    readonly map: Inline<Pinned<Vec<boolean | null>>>,
    /** Indexed by `IdentifierId.0`: the last round that has read `map`. */
    readonly readIn: Inline<Pinned<Vec<u32>>>,
    public round: u32,
    public changed: Changed,
  ) {}

  static new(identifierCount: usize): StableSidemap {
    "use inline";
    return new StableSidemap(
      /* map */ vecOf<boolean | null>(filled<boolean | null>(identifierCount, null)),
      /* readIn */ vecOf<u32>(filled<u32>(identifierCount, 0)),
      /* round */ 0,
      Changed.Nothing,
    );
  }

  startRound(this: Pinned<StableSidemap>): void {
    "use inline";
    this.round = (this.round + 1) >>> 0;
    this.changed = Changed.Nothing;
  }

  set(this: Pinned<StableSidemap>, id: IdentifierId, value: boolean): void {
    "use inline";
    if (this.map.room[id] !== value) {
      this.map.room[id] = value;
      const x = this.readIn.room[id] === this.round;
      const other = this.changed;
      const changed = x ? Changed.WhatWasRead : Changed.WhatWasNotRead;
      this.changed = changedCmp(changed, other) < 0 ? other : changed;
    }
  }

  read(this: Pinned<StableSidemap>, id: IdentifierId): boolean | null {
    "use inline";
    this.readIn.room[id] = this.round;
    return this.map.room[id];
  }

  handleInstruction(this: Pinned<StableSidemap>, instr: Pinned<Instruction>, env: Pinned<Environment>): void {
    const lvalueId = instr.lvalue.identifier;
    const value = instr.value;
    switch (value.kind) {
      case InstructionValueKind.CallExpression: {
        const callee = value.callee;
        const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
        if (evaluatesToStableTypeOrContainer(env, calleeTy)) {
          const lvalueTy = env.types.room[env.identifiers.room[lvalueId].type_];
          this.set(lvalueId, isStableType(lvalueTy));
          return;
        }
        return;
      }
      case InstructionValueKind.MethodCall: {
        const property = value.property;
        const propertyTy = env.types.room[env.identifiers.room[property.identifier].type_];
        if (evaluatesToStableTypeOrContainer(env, propertyTy)) {
          const lvalueTy = env.types.room[env.identifiers.room[lvalueId].type_];
          this.set(lvalueId, isStableType(lvalueTy));
          return;
        }
        return;
      }
      case InstructionValueKind.PropertyLoad: {
        const sourceId = value.object.identifier;
        if (this.read(sourceId) !== null) {
          const lvalueTy = env.types.room[env.identifiers.room[lvalueId].type_];
          if (isStableTypeContainer(lvalueTy)) {
            this.set(lvalueId, false);
            return;
          }
          if (isStableType(lvalueTy)) {
            this.set(lvalueId, true);
            return;
          }
          return;
        }
        return;
      }
      case InstructionValueKind.Destructure: {
        const val = value.value;
        const sourceId = val.identifier;
        if (this.read(sourceId) !== null) {
          const iterator = pinned(lvalues(instr));
          for (let place = iterator.next(); place !== null; place = iterator.next()) {
            const lid = place.identifier;
            const lidTy = env.types.room[env.identifiers.room[lid].type_];
            if (isStableTypeContainer(lidTy)) this.set(lid, false);
            else if (isStableType(lidTy)) this.set(lid, true);
          }
          return;
        }
        return;
      }
      case InstructionValueKind.StoreLocal: {
        const { lvalue, value: val } = value;
        const entry = this.read(val.identifier);
        if (entry !== null) {
          this.set(lvalueId, entry);
          this.set(lvalue.place.identifier, entry);
          return;
        }
        return;
      }
      case InstructionValueKind.LoadLocal: {
        const entry = this.read(value.place.identifier);
        if (entry !== null) {
          this.set(lvalueId, entry);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  isStable(this: Pinned<StableSidemap>, id: IdentifierId): boolean {
    return this.map.room[id] ?? false;
  }
}

function changedCmp(self: Changed, other: Changed): int {
  return orderOf(self, other);
}

/** What a round has changed, at the most. */
const enum Changed {
  Nothing,
  WhatWasNotRead,
  WhatWasRead,
}

/** The identifiers that the terminals in the post-dominator frontier of each block test. */
class ControlTests implements Value {
  constructor(
    readonly tests: Pinned<Vec<IdentifierId>>,
    /** Indexed by `BlockId.0`: from where to where in `tests`. */
    readonly ofBlock: Pinned<Vec<[u32, u32]>>,
  ) {}

  static new(blockCount: usize): ControlTests {
    "use inline";
    return new ControlTests(new Vec<u32>(), vecOf(filled(blockCount, [0, 0])));
  }

  anyIsReactive(blockId: BlockId, reactiveMap: Pinned<ReactivityMap>): boolean {
    "use inline";
    const [start, end] = this.ofBlock.room[blockId];
    return anyFrom(start, end, i => {
      const id = this.tests.room[i];
      return reactiveMap.isReactive(id);
    });
  }
}

function getHookKindForType(env: Pinned<Environment>, ty: Type): HookKind | null {
  return env.getHookKindForType(ty);
}

function isStableType(ty: Type): boolean {
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    const id = ty.shapeId;
    if (
      id === "BuiltInSetState" ||
      id === "BuiltInSetActionState" ||
      id === "BuiltInDispatch" ||
      id === "BuiltInStartTransition" ||
      id === "BuiltInSetOptimistic"
    )
      return true;
    return false;
  }
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === "BuiltInUseRefId") return true;
    return false;
  }
  return false;
}

function isStableTypeContainer(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    const id = ty.shapeId;
    if (
      id === "BuiltInUseState" ||
      id === "BuiltInUseActionState" ||
      id === "BuiltInUseReducer" ||
      id === "BuiltInUseOptimistic" ||
      id === "BuiltInUseTransition"
    )
      return true;
    return false;
  }
  return false;
}

function evaluatesToStableTypeOrContainer(env: Pinned<Environment>, calleeTy: Type): boolean {
  let result: HookKind | null | undefined;
  try {
    result = getHookKindForType(env, calleeTy);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    result = undefined;
  }
  const hookKind = result !== undefined ? result : null;
  if (hookKind !== null) {
    switch (hookKind) {
      case HookKind.UseState:
      case HookKind.UseReducer:
      case HookKind.UseActionState:
      case HookKind.UseRef:
      case HookKind.UseTransition:
      case HookKind.UseOptimistic:
        return true;
      default:
        return false;
    }
  } else {
    return false;
  }
}

function applyReactiveFlagsReplay(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  reactiveIds: Lasting<boolean[]>,
  stableSidemap: Pinned<StableSidemap>,
): void {
  // 1. Mark params
  const all = func.params.all();
  for (let i = 0; i < all.length; i++) {
    const ref = new Ref<ParamPattern>(all[i]);
    const place = paramPatternPlaceMut(ref);
    all[i] = ref.value;
    place.reactive = true;
  }
  // 2. Walk blocks
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    // 2a. Phi nodes
    for (const phi of block.phis.all()) {
      if (reactiveIds[phi.place.identifier]) phi.place.reactive = true;
      // Not in upstream, which flags no operand behind the first reactive one. `visitPhi` reads the flag.
      for (const item of phi.operands.valuesMut<Pinned<Place>, Records<Place>, Place>()) {
        if (reactiveIds[item.identifier]) item.reactive = true;
      }
    }
    // 2b. Instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      // Value operands: set reactive flag using canonical visitor,
      // and compute hasReactiveInput
      let hasReactiveInput: boolean = false;
      const apply = (place: Pinned<Place>): void => {
        if (reactiveIds[place.identifier]) {
          place.reactive = true;
          hasReactiveInput = true;
          return;
        }
      };
      const ref = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueOperandMut(ref, apply);
      instr.value = ref.value;
      // FunctionExpression/ObjectMethod context variables require env access
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        const at = loweredFunc.func;
        const innerFunc = env.functions.room[at];
        for (const item of innerFunc.context.all()) apply(item);
      }
      // Check hooks/use
      const instrX = instr.value;
      switch (instrX.kind) {
        case InstructionValueKind.CallExpression: {
          const callee = instrX.callee;
          const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
          let result: HookKind | null | undefined;
          try {
            result = getHookKindForType(env, calleeTy);
          } catch (e) {
            if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
            result = undefined;
          }
          if ((result !== undefined ? result : null) !== null || isUseOperatorType(calleeTy)) hasReactiveInput = true;
          break;
        }
        case InstructionValueKind.TaggedTemplateExpression:
          if (env.config.taggedTemplatesAreAlwaysCalled) {
            hasReactiveInput = true as boolean;
            break;
          }
          break;
        case InstructionValueKind.MethodCall: {
          const property = instrX.property;
          const propertyTy = env.types.room[env.identifiers.room[property.identifier].type_];
          let result: HookKind | null | undefined;
          try {
            result = getHookKindForType(env, propertyTy);
          } catch (e) {
            if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
            result = undefined;
          }
          if ((result !== undefined ? result : null) !== null || isUseOperatorType(propertyTy)) hasReactiveInput = true as boolean;
          break;
        }
      }
      // Lvalues: markReactive is called only when hasReactiveInput
      if (hasReactiveInput) {
        const lvalueId = instr.lvalue.identifier;
        if (!stableSidemap.isStable(lvalueId) && reactiveIds[lvalueId]) instr.lvalue.reactive = true as boolean;
        // Handle value lvalues — includes DeclareContext/StoreContext which
        // for_each_instruction_lvalue_mut skips, so we use a direct match.
        const x = instr.value;
        matched2: {
          let lvalue: Pinned<LValue>;
          let lvalue2: Pinned<Place>;
          arm2: {
            switch (x.kind) {
              case InstructionValueKind.DeclareLocal:
                lvalue = x.lvalue;
                break;
              case InstructionValueKind.DeclareContext:
                lvalue = x.lvalue;
                break;
              case InstructionValueKind.StoreLocal:
                lvalue = x.lvalue;
                break;
              case InstructionValueKind.StoreContext:
                lvalue = x.lvalue;
                break;
              case InstructionValueKind.Destructure: {
                let lvalue = x.lvalue;
                const ref = new Ref<Pattern>(lvalue.pattern);
                forEachPatternOperandMut(ref, place => {
                  if (!stableSidemap.isStable(place.identifier) && reactiveIds[place.identifier]) {
                    place.reactive = true as boolean;
                    return;
                  }
                });
                lvalue = lvalue.withPattern(ref.value);
                instr.value = withLvalueOfInstructionValue(instr.value, lvalue);
                break matched2;
              }
              case InstructionValueKind.PrefixUpdate:
                lvalue2 = x.lvalue;
                break arm2;
              case InstructionValueKind.PostfixUpdate:
                lvalue2 = x.lvalue;
                break arm2;
              default:
                break matched2;
            }
            const id = lvalue.place.identifier;
            if (!stableSidemap.isStable(id) && reactiveIds[id]) lvalue.place.reactive = true as boolean;
            break matched2;
          }
          const id = lvalue2.identifier;
          if (!stableSidemap.isStable(id) && reactiveIds[id]) lvalue2.reactive = true as boolean;
        }
      }
    }
    // 2c. Terminal operands
    const ref = new Ref<Terminal>(block.terminal);
    forEachTerminalOperandMut(ref, place => {
      if (reactiveIds[place.identifier]) {
        place.reactive = true;
        return;
      }
    });
    block.terminal = ref.value;
  }
  // 3. Apply to inner functions
  applyReactiveFlagsToInnerFunctions(func, env, reactiveIds);
}

function applyReactiveFlagsToInnerFunctions(func: Pinned<HirFunction>, env: Pinned<Environment>, reactiveIds: Lasting<boolean[]>): void {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        applyReactiveFlagsToInnerFunc(x.loweredFunc.func, env, reactiveIds);
      }
    }
  }
}

function applyReactiveFlagsToInnerFunc(funcId: FunctionId, env: Pinned<Environment>, reactiveIds: Lasting<boolean[]>): void {
  if (!env.hasStack()) return;
  // Collect nested function IDs first to avoid borrow issues
  const func = env.functions.room[funcId];
  const ids = pinned(new Vec<u32>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) ids.push(x.loweredFunc.func);
    }
  }
  // Apply reactive flags using canonical visitors
  const innerFunc = env.functions.room[funcId];
  const [keys, values] = innerFunc.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count2 = Math.min(keys.length, values.length);
  for (let i = 0; i < count2; i++) {
    const block = values[i];
    for (const instrId of block.instructions.all()) {
      const instr = innerFunc.instructions.room[instrId];
      const ref = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueOperandMut(ref, place => {
        if (reactiveIds[place.identifier]) {
          place.reactive = true;
          return;
        }
      });
      instr.value = ref.value;
    }
    const ref = new Ref<Terminal>(block.terminal);
    forEachTerminalOperandMut(ref, place => {
      if (reactiveIds[place.identifier]) {
        place.reactive = true;
        return;
      }
    });
    block.terminal = ref.value;
  }
  // Recurse into nested functions, and set reactive on their context variables
  for (const nestedId of ids.all()) {
    const nestedFunc = env.functions.room[nestedId];
    for (const item of nestedFunc.context.all()) if (reactiveIds[item.identifier]) item.reactive = true;
    applyReactiveFlagsToInnerFunc(nestedId, env, reactiveIds);
  }
}

// From src/react_compiler/inference/infer_reactive_places.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
