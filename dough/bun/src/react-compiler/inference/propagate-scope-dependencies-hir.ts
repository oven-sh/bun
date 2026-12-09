"use on demand";
"use among threads";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, isSameList, madeTimes, pinned, reversePart, roomy, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ctz64, letters, subarray, u64, wrapU64 } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { astAllocVec2, astAllocVecFromSlice_DependencyPathEntry } from "../../bun-alloc/index.ts";
import {
  type ArrayHashMap,
  arrayHashMapPropertyLiteralBoxDependencyNodeEntryAutoContextAstAllocDefault_Default,
  autoContextEql_PropertyLiteral,
  autoContextHash_PropertyLiteral,
} from "../../collections/array-hash-map.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import { partsHashOne, u32Hash } from "../../common/answers.ts";
import { ownPosition } from "../../common/traits.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter, Iter } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldInvariant,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  IdBitSet,
  IdMap,
  idMapEntriesValues_BlockIdBasicBlock,
  idMapIdentifierIdDependencyNodeAndBoolAstAllocDefault_Default,
  idMapScopeIdVecReactiveScopeDependencyAstAllocDefault_Default,
} from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  type DeclarationId,
  DependencyPathEntry,
  type EvaluationOrder,
  type FunctionId,
  GotoVariant,
  type HirFunction,
  type IdentifierId,
  type Instruction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  JsxAttributeKind,
  type LValue,
  type LoweredFunction,
  ManualMemoDependencyRootKind,
  type MutableRange,
  OfBlockId,
  OfFunctionId,
  OfIdentifierId,
  OfPropertyLiteral,
  ParamPatternKind,
  type Phi,
  type Place,
  PlaceOrSpreadKind,
  type PropertyLiteral,
  PropertyLiteralKind,
  ReactFunctionType,
  ReactiveScopeDeclaration,
  ReactiveScopeDependency,
  type ScopeId,
  type Terminal,
  TerminalKind,
  TypeCase,
  blockIdCmp,
  equalsPropertyLiteral,
  evaluationOrderCmp,
  instructionKindUnhoisted,
  isRefValueType,
  isUseRefType,
  propertyLiteralHash_1255,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import type { HookKind } from "../hir/object-shape.ts";
import { ScopeBlockInfoKind, ScopeBlockTraversal, operands, patternOperands, terminalOperands } from "../hir/visitors.ts";
import { arrayHashMapKeys, arrayHashMapValues, indexMapEntry, indexMapGet, newIndexMap } from "../index.ts";
import { findSemanticOnlyCaughtInstructions } from "../optimization/dead-code-elimination.ts";
import { placeholderFunction } from "../ssa/enter-ssa.ts";

function equalsProcessedInstr(processedInstr: ProcessedInstr, processedInstr2: ProcessedInstr): boolean {
  switch (processedInstr.kind) {
    case ProcessedInstrKind.Instruction:
      return processedInstr2.kind === ProcessedInstrKind.Instruction && processedInstr.value === processedInstr2.value;
    case ProcessedInstrKind.Terminal:
      return processedInstr2.kind === ProcessedInstrKind.Terminal && processedInstr.value === processedInstr2.value;
  }
}

function processedInstrEq(self: ProcessedInstr, other: ProcessedInstr): boolean {
  return equalsProcessedInstr(self, other);
}

/**
 * Main entry point: propagate scope dependencies through the HIR.
 * Corresponds to TS `propagateScopeDependenciesHIR(fn)`.
 */
export function propagateScopeDependenciesHir(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const usedOutsideDeclaringScope = pinned(findTemporariesUsedOutsideDeclaringScope(func, env));
  const temporaries = pinned(collectTemporariesSidemap(func, env, usedOutsideDeclaringScope));
  const optionalChainSidemap = collectOptionalChainSidemap(func, env);
  const { temporariesReadInOptional, processedInstrsInOptional, hoistableObjects } = optionalChainSidemap;
  const [working, registry]: [Pinned<IdMap<BlockId, Pinned<NodeSet>, Records<NodeSet>>>, Pinned<PropertyPathRegistry>] =
    collectHoistableAndPropagate(func, env, temporaries, hoistableObjects);
  // Convert to scope-keyed map
  const keyed = pinned(IdMap.new<Pinned<NodeSet>>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Scope) {
      const { scope, block: innerBlock } = terminal;
      const nodeIndices = working.get(innerBlock);
      if (nodeIndices !== null) keyed.insert(scope, nodeIndices);
    }
  }
  // Merge temporaries + temporariesReadInOptional
  const temporariesReadInOptionalAll = temporariesReadInOptional.index.keys.all();
  const reactiveScopeDependencys = temporariesReadInOptional.values.all();
  const count2 = Math.min(temporariesReadInOptionalAll.length, reactiveScopeDependencys.length);
  for (let i = 0; i < count2; i++) {
    const k = temporariesReadInOptionalAll[i];
    const v = reactiveScopeDependencys[i];
    temporaries.insert_2<Pinned<ReactiveScopeDependency>>(k, v.clone());
  }
  const scopeDeps = pinned(collectDependencies(func, env, temporaries, processedInstrsInOptional));
  // Derive the minimal set of hoistable dependencies for each scope.
  const trees = pinned(HashMap.default2_2<Pinned<NodeSet>, Pinned<ReactiveScopeDependencyTreeHIR>, typeof OfNodeSet>(OfNodeSet));
  const keys = scopeDeps.keys<
    Pinned<Records<ReactiveScopeDependency>>,
    Vec<Pinned<Records<ReactiveScopeDependency>>>,
    Pinned<Records<ReactiveScopeDependency>>
  >();
  const scopeDepsEntriesValues = scopeDeps.entriesValues<
    Pinned<Records<ReactiveScopeDependency>>,
    Vec<Pinned<Records<ReactiveScopeDependency>>>,
    Pinned<Records<ReactiveScopeDependency>>
  >();
  const count3 = Math.min(keys.length, scopeDepsEntriesValues.length);
  for (let i = 0; i < count3; i++) {
    const scopeId = keys[i];
    const deps = scopeDepsEntriesValues[i];
    if (deps.length === 0) continue;
    const hoistables = keyed.get(scopeId);
    let hoistables2: Pinned<NodeSet>;
    try {
      if (hoistables === null)
        throw new ThrownCompilerError(coldInvariant("[PropagateScopeDependencies] Scope not found in tracked blocks", null, null));
      hoistables2 = hoistables;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    // Step 2: Calculate hoistable dependencies using the tree.
    const entry: Entry<
      Pinned<NodeSet>,
      Pinned<ReactiveScopeDependencyTreeHIR>,
      VacantEntry<Pinned<NodeSet>, Pinned<ReactiveScopeDependencyTreeHIR>, Records<ReactiveScopeDependencyTreeHIR>>,
      Records<ReactiveScopeDependencyTreeHIR>
    > = trees.entry(hoistables2);
    let tree: Pinned<ReactiveScopeDependencyTreeHIR>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      tree = it.rows.values.room[it.at];
    } else {
      const it = entry.value;
      const all = hoistables2.words.all();
      const vec = pinned(new Vec<Pinned<ReactiveScopeDependency>>());
      for (let part = 0; part < all.length; part++) {
        const word = all[part];
        let rest = word;
        const next = (): usize | null => {
          if (rest === 0n) return null;
          const bit = ctz64(rest);
          rest &= wrapU64(rest - 1n);
          return part * 64 + bit;
        };
        for (let item = next(); item !== null; item = next()) vec.push(registry.nodes.room[item].fullPath);
      }
      tree = it.insert(ReactiveScopeDependencyTreeHIR.new(vec.all(), env));
    }
    tree.depRoots.become(
      newIndexMap<IdMap<IdentifierId, [Pinned<DependencyNode>, boolean]>>(idMapIdentifierIdDependencyNodeAndBoolAstAllocDefault_Default),
    );
    for (const dep of deps.all()) tree.addDependency(dep.clone(), env);
    // Step 3: Reduce dependencies to a minimal set.
    const candidates = pinned(tree.deriveMinimalDependencies(env));
    const scope = env.scopes.room[scopeId];
    for (const candidate of candidates.all()) {
      const alreadyExists = scope.dependencies.all().some(x => {
        const existingDeclId = env.identifiers.room[x.identifier].declarationId;
        const candidateDeclId = env.identifiers.room[candidate.identifier].declarationId;
        return existingDeclId === candidateDeclId && areEqualPaths(x.path.all(), candidate.path.all());
      });
      if (!alreadyExists) scope.dependencies.push(candidate);
    }
  }
}

function areEqualPaths(a: Lasting<DependencyPathEntry[]>, b: Lasting<DependencyPathEntry[]>): boolean {
  let holds = a.length === b.length;
  if (holds) {
    const count = Math.min(a.length, b.length);
    holds = allFrom(0, count, i => {
      const ai = a[i];
      const bi = b[i];
      return equalsPropertyLiteral(ai.property, bi.property) && ai.optional === bi.optional;
    });
  }
  return holds;
}

/** Corresponds to TS `findTemporariesUsedOutsideDeclaringScope`. */
function findTemporariesUsedOutsideDeclaringScope(func: Pinned<HirFunction>, env: Pinned<Environment>): IdBitSet<DeclarationId> {
  const declarations = pinned(IdMap.new<u32>());
  const prunedScopes = pinned(IdBitSet.new<ScopeId>());
  const traversal = pinned(ScopeBlockTraversal.new());
  const usedOutsideDeclaringScope = pinned(IdBitSet.new<DeclarationId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    // recordScopes
    traversal.recordScopes(block);
    const scopeStartInfo = traversal.blockInfos.get(blockId);
    if (scopeStartInfo !== null && scopeStartInfo.kind === ScopeBlockInfoKind.Begin && scopeStartInfo.pruned) {
      prunedScopes.insert(scopeStartInfo.scope);
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      // Handle operands
      const iterator = pinned(operands(instr.value, env.functions.all()));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        const placeId = operand.identifier;
        const declId = env.identifiers.room[placeId].declarationId;
        const declaringScope = declarations.get(declId);
        if (declaringScope !== null && !traversal.isScopeActive(declaringScope) && !prunedScopes.contains(declaringScope))
          usedOutsideDeclaringScope.insert(declId);
      }
      // Handle instruction (track declarations)
      const currentScope = traversal.currentScope();
      if (currentScope !== null && !prunedScopes.contains(currentScope)) {
        const x = instr.value;
        if (
          x.kind === InstructionValueKind.LoadLocal ||
          x.kind === InstructionValueKind.LoadContext ||
          x.kind === InstructionValueKind.PropertyLoad
        ) {
          const declId = env.identifiers.room[instr.lvalue.identifier].declarationId;
          declarations.insert(declId, currentScope);
        }
      }
    }
    // Terminal operands
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      const placeId = operand.identifier;
      const declId = env.identifiers.room[placeId].declarationId;
      const declaringScope = declarations.get(declId);
      if (declaringScope !== null && !traversal.isScopeActive(declaringScope) && !prunedScopes.contains(declaringScope))
        usedOutsideDeclaringScope.insert(declId);
    }
  }
  return usedOutsideDeclaringScope.moved();
}

/** Corresponds to TS `collectTemporariesSidemap`. */
function collectTemporariesSidemap(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  usedOutsideDeclaringScope: Pinned<IdBitSet<DeclarationId>>,
): IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>> {
  const temporaries = pinned(IdMap.new_2<Pinned<ReactiveScopeDependency>>());
  collectTemporariesSidemapImpl(func, env, usedOutsideDeclaringScope, temporaries, null);
  return temporaries.moved();
}

/** Corresponds to TS `isLoadContextMutable`. */
function isLoadContextMutable(value: InstructionValue, id: EvaluationOrder, env: Pinned<Environment>): boolean {
  if (value.kind === InstructionValueKind.LoadContext) {
    const place = value.place;
    const scopeId = env.identifiers.room[place.identifier].scope;
    if (scopeId !== null) {
      const scopeRange = env.scopes.room[scopeId].range;
      return evaluationOrderCmp(id, scopeRange.end) >= 0;
    }
  }
  return false;
}

/** Recursive implementation. Corresponds to TS `collectTemporariesSidemapImpl`. */
function collectTemporariesSidemapImpl(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  usedOutsideDeclaringScope: Pinned<IdBitSet<DeclarationId>>,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
  innerFnContext: EvaluationOrder | null,
): void {
  if (!env.hasStack()) return;
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const instrEvalOrder = innerFnContext ?? instr.id;
      const lvalueDeclId = env.identifiers.room[instr.lvalue.identifier].declarationId;
      const usedOutside = usedOutsideDeclaringScope.contains(lvalueDeclId);
      const value = instr.value;
      let loweredFunc: LoweredFunction;
      switch (value.kind) {
        case InstructionValueKind.PropertyLoad: {
          const { object, property, loc } = value;
          if (!usedOutside) {
            if (innerFnContext === null || temporaries.containsKey(object.identifier)) {
              const prop = pinned(getProperty(object, property, false, loc, temporaries, env));
              temporaries.insert_2<Pinned<ReactiveScopeDependency>>(instr.lvalue.identifier, prop);
            }
            continue;
          }
          continue;
        }
        case InstructionValueKind.LoadLocal: {
          const { place, loc } = value;
          if (
            env.identifiers.room[instr.lvalue.identifier].name === null &&
            env.identifiers.room[place.identifier].name !== null &&
            !usedOutside
          ) {
            const holds = innerFnContext === null || func.context.all().some(x => x.identifier === place.identifier);
            if (holds)
              temporaries.insert_2<Pinned<ReactiveScopeDependency>>(
                instr.lvalue.identifier,
                new ReactiveScopeDependency(place.identifier, place.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), loc),
              );
            continue;
          }
          continue;
        }
        case InstructionValueKind.LoadContext: {
          const { place, loc } = value;
          if (
            isLoadContextMutable(value, instrEvalOrder, env) &&
            env.identifiers.room[instr.lvalue.identifier].name === null &&
            env.identifiers.room[place.identifier].name !== null &&
            !usedOutside
          ) {
            const holds = innerFnContext === null || func.context.all().some(x => x.identifier === place.identifier);
            if (holds)
              temporaries.insert_2<Pinned<ReactiveScopeDependency>>(
                instr.lvalue.identifier,
                new ReactiveScopeDependency(place.identifier, place.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), loc),
              );
            continue;
          }
          continue;
        }
        case InstructionValueKind.FunctionExpression:
          loweredFunc = value.loweredFunc;
          break;
        case InstructionValueKind.ObjectMethod:
          loweredFunc = value.loweredFunc;
          break;
        default:
          continue;
      }
      const innerFunc = env.functions.room[loweredFunc.func];
      const ctx = innerFnContext ?? instr.id;
      collectTemporariesSidemapImpl(innerFunc, env, usedOutsideDeclaringScope, temporaries, ctx);
    }
  }
}

/** Corresponds to TS `getProperty`. */
function getProperty(
  object: Pinned<Place>,
  propertyName: PropertyLiteral,
  optional: boolean,
  loc: SourceLocation | null,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
  env: Pinned<Environment>,
): ReactiveScopeDependency {
  const resolved = temporaries.get(object.identifier);
  if (resolved !== null) {
    const path = pinned(recordsOver(recordsMade(resolved.path.length, i => pinned(resolved.path.room[i].clone()))));
    path.push(new DependencyPathEntry(propertyName, optional, loc));
    return new ReactiveScopeDependency(resolved.identifier, resolved.reactive, path.moved(), loc);
  }
  const { identifier: x, reactive: x2 } = object;
  const v = pinned(astAllocVec2<Pinned<DependencyPathEntry>>());
  v.push(new DependencyPathEntry(propertyName, optional, loc));
  return new ReactiveScopeDependency(/* identifier */ x, /* reactive */ x2, /* path */ v.moved(), loc);
}

class OptionalChainSidemap implements Value {
  constructor(
    readonly temporariesReadInOptional: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
    readonly processedInstrsInOptional: Pinned<HashSet<ProcessedInstr, typeof OfProcessedInstr>>,
    readonly hoistableObjects: Pinned<IdMap<BlockId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
  ) {}
}

function processedInstrHash_418(self: ProcessedInstr, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === ProcessedInstrKind.Instruction) {
    const self0 = self.value;
    u32Hash(self0, state);
    return;
  }
  const self0 = self.value;
  u32Hash(self0, state);
}

/**
 * We track processed instructions/terminals by their lvalue IdentifierId + block id.
 * In TS this uses reference identity (Set<Instruction | Terminal>).
 * We use IdentifierId for instructions (globally unique across functions) and
 * BlockId for terminals. Note: EvaluationOrder (instruction id) is NOT unique
 * across functions, so we cannot use it here.
 */
const enum ProcessedInstrKind {
  Instruction,
  Terminal,
}
type ProcessedInstr =
  | { readonly kind: ProcessedInstrKind.Instruction; readonly value: IdentifierId }
  | { readonly kind: ProcessedInstrKind.Terminal; readonly value: BlockId };

function collectOptionalChainSidemap(func: Pinned<HirFunction>, env: Pinned<Environment>): OptionalChainSidemap {
  const ctx = pinned(
    new OptionalTraversalContext(
      /* seenOptionals */ HashSet.default2(OfBlockId),
      /* processedInstrsInOptional */ HashSet.default2(OfProcessedInstr),
      /* temporariesReadInOptional */ IdMap.new_2(),
      /* hoistableObjects */ IdMap.new_2(),
    ),
  );
  traverseFunctionOptional(func, env, ctx);
  return new OptionalChainSidemap(
    ctx.temporariesReadInOptional.moved(),
    ctx.processedInstrsInOptional.moved(),
    ctx.hoistableObjects.moved(),
  );
}

class OptionalTraversalContext implements Value {
  constructor(
    readonly seenOptionals: Inline<Pinned<HashSet<BlockId, typeof OfBlockId>>>,
    readonly processedInstrsInOptional: Inline<Pinned<HashSet<ProcessedInstr, typeof OfProcessedInstr>>>,
    readonly temporariesReadInOptional: Inline<
      Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>
    >,
    readonly hoistableObjects: Inline<Pinned<IdMap<BlockId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>>,
  ) {}
}

function traverseFunctionOptional(func: Pinned<HirFunction>, env: Pinned<Environment>, ctx: Pinned<OptionalTraversalContext>): void {
  if (!env.hasStack()) return;
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        const innerFunc = env.functions.room[loweredFunc.func];
        traverseFunctionOptional(innerFunc, env, ctx);
      }
    }
    if (block.terminal.kind === TerminalKind.Optional) {
      if (!ctx.seenOptionals.has(block.id)) traverseOptionalBlock(block, func, env, ctx, null);
    }
  }
}

class MatchConsequentResult implements Value {
  constructor(
    readonly consequentId: IdentifierId,
    readonly property: PropertyLiteral,
    readonly propertyId: IdentifierId,
    readonly storeLocalLvalueId: IdentifierId,
    readonly consequentGoto: BlockId,
    readonly propertyLoadLoc: SourceLocation | null,
  ) {}
}

function matchOptionalTestBlock(test: Terminal, func: Pinned<HirFunction>, env: Pinned<Environment>): MatchConsequentResult | null {
  if (test.kind !== TerminalKind.Branch) return null;
  const { test: test2, consequent, alternate } = test;
  const consequentBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
    func.body.blocks,
    consequent,
    ownPosition,
    idMapEntriesValues_BlockIdBasicBlock,
  );
  if (consequentBlock === null) return null;
  if (consequentBlock.instructions.length !== 2) return null;
  const instr = func.instructions.room[consequentBlock.instructions.room[0]];
  const funcInstr = func.instructions.room[consequentBlock.instructions.room[1]];
  const x = instr.value;
  if (x.kind !== InstructionValueKind.PropertyLoad) return null;
  const { object, property, loc } = x;
  const funcInstrX = funcInstr.value;
  if (funcInstrX.kind !== InstructionValueKind.StoreLocal) return null;
  const { value, lvalue } = funcInstrX;
  // Verify the store local's value matches the property load's lvalue
  if (value.identifier !== instr.lvalue.identifier) return null;
  const storeLocalValue = lvalue.place;
  // Verify property load's object matches the test
  if (object.identifier !== test2.identifier) return null;
  // Check consequent block terminal is goto break
  const terminal = consequentBlock.terminal;
  if (terminal.kind === TerminalKind.Goto && terminal.variant === GotoVariant.Break) {
    const gotoBlock = terminal.block;
    // Verify alternate block structure
    const alternateBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      alternate,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    if (alternateBlock === null) return null;
    if (alternateBlock.instructions.length !== 2) return null;
    const altInstr = func.instructions.room[alternateBlock.instructions.room[0]];
    const funcAltInstr = func.instructions.room[alternateBlock.instructions.room[1]];
    const x = altInstr.value;
    const funcAltInstrX = funcAltInstr.value;
    if (!(x.kind === InstructionValueKind.Primitive && funcAltInstrX.kind === InstructionValueKind.StoreLocal)) return null;
    return new MatchConsequentResult(
      /* consequentId */ storeLocalValue.identifier,
      property,
      /* propertyId */ instr.lvalue.identifier,
      funcInstr.lvalue.identifier,
      /* consequentGoto */ gotoBlock,
      loc,
    );
  }
  return null;
}

function traverseOptionalBlock(
  optionalBlock: Pinned<BasicBlock>,
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  ctx: Pinned<OptionalTraversalContext>,
  outerAlternate: BlockId | null,
): IdentifierId | null {
  if (!env.hasStack()) return null;
  ctx.seenOptionals.insert(optionalBlock.id);
  const terminal = optionalBlock.terminal;
  if (terminal.kind !== TerminalKind.Optional) return null;
  const { test, optional, fallthrough } = terminal;
  const maybeTestBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
    func.body.blocks,
    test,
    ownPosition,
    idMapEntriesValues_BlockIdBasicBlock,
  );
  if (maybeTestBlock === null) return null;
  const maybeTestBlockTerminal = maybeTestBlock.terminal;
  let testTerminal: Terminal;
  let baseObject: Pinned<ReactiveScopeDependency>;
  let testId: u32;
  if (maybeTestBlockTerminal.kind === TerminalKind.Branch) {
    // Base case: optional must be true
    if (!optional) return null;
    // Match base expression that is straightforward PropertyLoad chain
    if (maybeTestBlock.instructions.length === 0) return null;
    const firstInstr = func.instructions.room[maybeTestBlock.instructions.room[0]];
    if (firstInstr.value.kind !== InstructionValueKind.LoadLocal) return null;
    const path = pinned(astAllocVec2<Pinned<DependencyPathEntry>>());
    const end = maybeTestBlock.instructions.length;
    for (let i = 1; i < end; i++) {
      const currInstr = func.instructions.room[maybeTestBlock.instructions.room[i]];
      const prevInstr = func.instructions.room[maybeTestBlock.instructions.room[i - 1]];
      const x = currInstr.value;
      if (x.kind === InstructionValueKind.PropertyLoad && x.object.identifier === prevInstr.lvalue.identifier) {
        path.push(new DependencyPathEntry(x.property, false, x.loc));
      } else {
        return null;
      }
    }
    // Verify test expression matches last instruction's lvalue
    if (maybeTestBlock.instructions.length === 0) unreachable();
    const lastInstrId = maybeTestBlock.instructions.room[maybeTestBlock.instructions.length - 1];
    const lastInstr = func.instructions.room[lastInstrId];
    const terminal = maybeTestBlock.terminal;
    if (terminal.kind !== TerminalKind.Branch) return null;
    const testIdent = terminal.test.identifier;
    if (testIdent !== lastInstr.lvalue.identifier) return null;
    const x = firstInstr.value as InstructionValue;
    if (x.kind !== InstructionValueKind.LoadLocal) return null;
    const firstPlace = x.place;
    const base = pinned(new ReactiveScopeDependency(firstPlace.identifier, firstPlace.reactive, path.moved(), firstPlace.loc));
    testTerminal = maybeTestBlock.terminal;
    baseObject = base;
    testId = test;
  } else if (maybeTestBlockTerminal.kind === TerminalKind.Optional) {
    const innerFallthrough = maybeTestBlockTerminal.fallthrough;
    const testBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      innerFallthrough,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    if (testBlock === null) return null;
    if (testBlock.terminal.kind !== TerminalKind.Branch) return null;
    // Recurse into inner optional
    const terminal = testBlock.terminal as Terminal;
    const innerAlternate = terminal.kind === TerminalKind.Branch ? terminal.alternate : null;
    const innerOptionalResult = traverseOptionalBlock(maybeTestBlock, func, env, ctx, innerAlternate);
    if (innerOptionalResult === null) return null;
    // Check that inner optional is part of the same chain
    const testBlockTerminal = testBlock.terminal as Terminal;
    if (testBlockTerminal.kind !== TerminalKind.Branch) return null;
    const testIdent = testBlockTerminal.test.identifier;
    if (testIdent !== innerOptionalResult) return null;
    if (!optional) {
      // Non-optional load: record that PropertyLoads from inner optional are hoistable
      const innerDep = ctx.temporariesReadInOptional.get(innerOptionalResult);
      if (innerDep !== null) ctx.hoistableObjects.insert_2<Pinned<ReactiveScopeDependency>>(optionalBlock.id, innerDep.clone());
    }
    const reactiveScopeDependency = ctx.temporariesReadInOptional.get(innerOptionalResult);
    if (reactiveScopeDependency === null) return null;
    const base = pinned(reactiveScopeDependency.clone());
    testTerminal = testBlock.terminal;
    baseObject = base;
    testId = innerFallthrough;
  } else {
    return null;
  }
  // Verify alternate matches outer_alternate if present
  if (outerAlternate !== null) {
    if (testTerminal.kind !== TerminalKind.Branch) return null;
    const alternate = testTerminal.alternate;
    if (alternate === outerAlternate) {
      // Verify optional block has no instructions
      if (optionalBlock.instructions.length !== 0) return null;
    }
  }
  const matchResult = matchOptionalTestBlock(testTerminal, func, env);
  if (matchResult === null) return null;
  // Verify consequent goto matches optional fallthrough
  if (matchResult.consequentGoto !== fallthrough) return null;
  const identifier = baseObject.identifier;
  const reactive = baseObject.reactive;
  const p = pinned(recordsOver(recordsMade(baseObject.path.length, i => pinned(baseObject.path.room[i].clone()))));
  p.push(new DependencyPathEntry(matchResult.property, optional, matchResult.propertyLoadLoc));
  const load = pinned(new ReactiveScopeDependency(identifier, reactive, /* path */ p.moved(), matchResult.propertyLoadLoc));
  ctx.processedInstrsInOptional.insert({ kind: ProcessedInstrKind.Instruction, value: matchResult.storeLocalLvalueId });
  // Find the block ID for this terminal
  // The terminal belongs to either maybe_test_block or the fallthrough block of inner optional
  // We need to identify which block this terminal belongs to.
  // For the base case, it's test_block_id.
  // For nested optional, it's the fallthrough block.
  // We'll use the block_id approach based on what we know.
  // Actually, we tracked the terminal by its block, so we need to find which block
  // contains this terminal. Let's use a pragmatic approach:
  // The test terminal we matched was from maybe_test_block or from the inner fallthrough block.
  // We'll search for it.
  // For the base case (Branch terminal at maybe_test_block), block_id = test_block_id
  // For the nested case, the test terminal is at the fallthrough block of inner optional
  // In either case, we stored the terminal as test_terminal which comes from a known block.
  // We need to find the block that owns this terminal.
  // Let's take a simpler approach: find the block whose terminal matches
  // This is the block we got test_terminal from.
  // In the first branch of the match, test_terminal = &maybe_test_block.terminal
  //   and maybe_test_block.id = test_block_id
  // In the second branch, test_terminal = &test_block.terminal
  //   and test_block = func.body.blocks.get(inner_fallthrough)
  // We can't easily tell which case we're in here since we're past the match.
  // Actually, since test_terminal is a reference to a terminal in a block,
  // we can just look up which block it belongs to by finding blocks whose terminal
  // pointer matches. But that's expensive. Instead, let's use the block approach
  // and find the block from the terminal's properties.
  // For simplicity, use a sentinel approach: just check all blocks.
  // This is O(n) but only happens for optional chains.
  ctx.processedInstrsInOptional.insert({
    kind: ProcessedInstrKind.Terminal,
    value: testTerminal.kind === TerminalKind.Branch ? testId : 0,
  });
  ctx.temporariesReadInOptional.insert_2<Pinned<ReactiveScopeDependency>>(matchResult.consequentId, load.clone());
  ctx.temporariesReadInOptional.insert_2<Pinned<ReactiveScopeDependency>>(matchResult.propertyId, load);
  return matchResult.consequentId;
}

class PropertyPathNode implements Value {
  constructor(
    readonly properties: Inline<Pinned<HashMap<PropertyLiteral, usize, typeof OfPropertyLiteral>>>,
    readonly optionalProperties: Inline<Pinned<HashMap<PropertyLiteral, usize, typeof OfPropertyLiteral>>>,
    readonly fullPath: Inline<Pinned<ReactiveScopeDependency>>,
    public hasOptional: boolean,
  ) {}

  moved(): PropertyPathNode {
    return new PropertyPathNode(this.properties.moved(), this.optionalProperties.moved(), this.fullPath.moved(), this.hasOptional);
  }

  become(this: Pinned<PropertyPathNode>, other: PropertyPathNode): void {
    this.properties.become(other.properties);
    this.optionalProperties.become(other.optionalProperties);
    this.fullPath.become(other.fullPath);
    this.hasOptional = other.hasOptional;
  }
}

class PropertyPathRegistry implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<PropertyPathNode>>>,
    readonly roots: Inline<Pinned<IdMap<IdentifierId, usize>>>,
    /** The nodes with `hasOptional`. */
    readonly optionalNodes: Inline<Pinned<NodeSet>>,
  ) {}

  static new(): PropertyPathRegistry {
    "use inline";
    return new PropertyPathRegistry(new Records<PropertyPathNode>(), IdMap.new(), NodeSet.default());
  }

  getOrCreateIdentifier(
    this: Pinned<PropertyPathRegistry>,
    identifierId: IdentifierId,
    reactive: boolean,
    loc: SourceLocation | null,
  ): usize {
    const idx = this.roots.get(identifierId);
    if (idx !== null) return idx;
    const idx2 = this.nodes.length;
    this.nodes.push(
      new PropertyPathNode(
        /* properties */ HashMap.default2(OfPropertyLiteral),
        /* optionalProperties */ HashMap.default2(OfPropertyLiteral),
        /* fullPath */ new ReactiveScopeDependency(identifierId, reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), loc),
        /* hasOptional */ false,
      ),
    );
    this.roots.insert(identifierId, idx2);
    return idx2;
  }

  getOrCreatePropertyEntry(this: Pinned<PropertyPathRegistry>, parentIdx: usize, entry: Pinned<DependencyPathEntry>): usize {
    const mapKey = entry.property;
    const existing: usize | null = entry.optional
      ? this.nodes.room[parentIdx].optionalProperties.get(mapKey)
      : this.nodes.room[parentIdx].properties.get(mapKey);
    if (existing !== null) return existing;
    const parentFullPath = pinned(this.nodes.room[parentIdx].fullPath.clone());
    const parentHasOptional = this.nodes.room[parentIdx].hasOptional;
    const idx = this.nodes.length;
    const newPath = pinned(recordsOver(recordsMade(parentFullPath.path.length, i => pinned(parentFullPath.path.room[i].clone()))));
    newPath.push(entry.clone());
    this.nodes.push(
      new PropertyPathNode(
        /* properties */ HashMap.default2(OfPropertyLiteral),
        /* optionalProperties */ HashMap.default2(OfPropertyLiteral),
        new ReactiveScopeDependency(parentFullPath.identifier, parentFullPath.reactive, newPath.moved(), entry.loc),
        parentHasOptional || entry.optional,
      ),
    );
    if (parentHasOptional || entry.optional) this.optionalNodes.insert(idx);
    if (entry.optional) this.nodes.room[parentIdx].optionalProperties.insert(mapKey, idx);
    else this.nodes.room[parentIdx].properties.insert(mapKey, idx);
    return idx;
  }

  getOrCreateProperty(this: Pinned<PropertyPathRegistry>, dep: Pinned<ReactiveScopeDependency>): usize {
    "use inline";
    let curr: usize = this.getOrCreateIdentifier(dep.identifier, dep.reactive, dep.loc);
    for (const item of dep.path.all()) curr = this.getOrCreatePropertyEntry(curr, item);
    return curr;
  }
}

/** Indices into `PropertyPathRegistry.nodes`, ascending. The last word is never 0: `==` compares sets. */
class NodeSet implements Value {
  constructor(readonly words: Inline<Pinned<Vec<u64>>>) {}

  moved(): NodeSet {
    return new NodeSet(this.words.moved());
  }

  become(this: Pinned<NodeSet>, other: NodeSet): void {
    this.words.become(other.words);
  }

  swapWith(this: Pinned<NodeSet>, other: Pinned<NodeSet>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<NodeSet>): NodeSet {
    return new NodeSet(this.words.clone());
  }

  equals(this: Pinned<NodeSet>, nodeSet: Pinned<NodeSet>): boolean {
    return isSameList<u64>(this.words.all(), nodeSet.words.all(), (x, y) => x === y);
  }

  eq(this: Pinned<NodeSet>, other: Pinned<NodeSet>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<NodeSet>, other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(this: Pinned<NodeSet>): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  static default(): NodeSet {
    return new NodeSet(new Vec<u64>());
  }

  hash2(this: Pinned<NodeSet>, state: Pinned<FxHasher>): void {
    "use inline";
    state.writeUsize(this.words.length);
    for (const word of this.words.all()) state.writeU64(word);
  }

  contains(this: Pinned<NodeSet>, index: usize): boolean {
    "use inline";
    const at = Math.trunc(index / 64);
    return at < this.words.length && (this.words.room[at] & wrapU64(1n << u64(index % 64))) !== 0n;
  }

  insert(this: Pinned<NodeSet>, index: usize): void {
    if (Math.trunc(index / 64) >= this.words.length) this.words.resize(Math.trunc(index / 64) + 1, 0n);
    this.words.room[Math.trunc(index / 64)] |= wrapU64(1n << u64(index % 64));
  }

  remove(this: Pinned<NodeSet>, index: usize): void {
    const at = Math.trunc(index / 64);
    if (at < this.words.length) this.words.room[at] &= wrapU64(~wrapU64(1n << u64(index % 64)));
    this.trim();
  }

  trim(this: Pinned<NodeSet>): void {
    "use inline";
    while (this.words.length > 0 && this.words.room[this.words.length - 1] === 0n) if (this.words.length > 0) this.words.pop();
  }

  unionWith(this: Pinned<NodeSet>, other: Pinned<NodeSet>): void {
    if (other.words.length > this.words.length) this.words.resize(other.words.length, 0n);
    const all = this.words.all();
    const otherAll = other.words.all();
    const count = Math.min(all.length, otherAll.length);
    for (let i = 0; i < count; i++) {
      const theirs = otherAll[i];
      all[i] |= theirs;
    }
  }

  intersectWith(this: Pinned<NodeSet>, other: Pinned<NodeSet>): void {
    this.words.truncate(other.words.length);
    const all = this.words.all();
    const otherAll = other.words.all();
    const count = Math.min(all.length, otherAll.length);
    for (let i = 0; i < count; i++) {
      const theirs = otherAll[i];
      all[i] &= theirs;
    }
    this.trim();
  }

  intersects(this: Pinned<NodeSet>, other: Pinned<NodeSet>): boolean {
    const all = this.words.all();
    const otherAll = other.words.all();
    const count = Math.min(all.length, otherAll.length);
    return anyFrom(0, count, i => (all[i] & otherAll[i]) !== 0n);
  }
}

/**
 * Reduces optional chains in a set of property path nodes.
 *
 * Any two optional chains with different operations (`.` vs `?.`) but the same set
 * of property string paths de-duplicates. If unconditional reads from `<base>` are
 * hoistable (i.e., `<base>` is in the set), we replace `<base>?.PROPERTY` with
 * `<base>.PROPERTY`.
 *
 * Port of `reduceMaybeOptionalChains` from CollectHoistablePropertyLoads.ts.
 */
function reduceMaybeOptionalChains(nodes: Pinned<NodeSet>, registry: Pinned<PropertyPathRegistry>): void {
  if (!nodes.intersects(registry.optionalNodes)) return;
  // Collect indices of nodes that have optional in their path
  const optionalChainNodes = pinned(nodes.clone());
  optionalChainNodes.intersectWith(registry.optionalNodes);
  for (;;) {
    let changed: boolean = false;
    // Collect the indices to process (snapshot to avoid borrow issues)
    const all = optionalChainNodes.words.all();
    const toProcess = pinned(new Vec<usize>());
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      let rest = word;
      const next = (): usize | null => {
        if (rest === 0n) return null;
        const bit = ctz64(rest);
        rest &= wrapU64(rest - 1n);
        return part * 64 + bit;
      };
      for (let item = next(); item !== null; item = next()) toProcess.push(item);
    }
    for (const originalIdx of toProcess.all()) {
      const fullPath = pinned(registry.nodes.room[originalIdx].fullPath.clone());
      let currNode: usize = registry.getOrCreateIdentifier(fullPath.identifier, fullPath.reactive, fullPath.loc);
      for (const item of fullPath.path.all()) {
        // If the base is known to be non-null (in the set), replace optional with non-optional
        const nextEntry =
          item.optional && nodes.contains(currNode)
            ? pinned(new DependencyPathEntry(item.property, false, item.loc))
            : pinned(item.clone());
        currNode = registry.getOrCreatePropertyEntry(currNode, nextEntry);
      }
      if (currNode !== originalIdx) {
        changed = true;
        optionalChainNodes.remove(originalIdx);
        optionalChainNodes.insert(currNode);
        nodes.remove(originalIdx);
        nodes.insert(currNode);
      }
    }
    if (!changed) return;
  }
}

class BlockInfo implements Value {
  constructor(readonly assumedNonNullObjects: Inline<Pinned<NodeSet>>) {}

  moved(): BlockInfo {
    return new BlockInfo(this.assumedNonNullObjects.moved());
  }

  become(this: Pinned<BlockInfo>, other: BlockInfo): void {
    this.assumedNonNullObjects.become(other.assumedNonNullObjects);
  }

  swapWith(this: Pinned<BlockInfo>, other: Pinned<BlockInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class CollectHoistableContext implements Value {
  constructor(
    readonly temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
    readonly knownImmutableIdentifiers: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
    readonly hoistableFromOptionals: Pinned<IdMap<BlockId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
    readonly nestedFnImmutableContext: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>> | null,
    readonly assumedInvokedFns: Pinned<HashSet<FunctionId, typeof OfFunctionId>>,
  ) {}
}

function isImmutableAtInstr(
  identifierId: IdentifierId,
  instrId: EvaluationOrder,
  env: Pinned<Environment>,
  ctx: CollectHoistableContext,
): boolean {
  const nestedCtx = ctx.nestedFnImmutableContext;
  if (nestedCtx !== null) {
    return nestedCtx.has(identifierId);
  }
  const ident = env.identifiers.room[identifierId];
  const mutableAtInstr =
    evaluationOrderCmp(ident.mutableRange.end, (ident.mutableRange.start + 1) >>> 0) > 0 &&
    ident.scope !== null &&
    holdsFor(env.scopes.room[ident.scope], scope => inRange(instrId, scope.range));
  if (!mutableAtInstr) return true;
  return ctx.knownImmutableIdentifiers.has(identifierId);
}

function inRange(id: EvaluationOrder, range: Pinned<MutableRange>): boolean {
  "use inline";
  return evaluationOrderCmp(id, range.start) >= 0 && evaluationOrderCmp(id, range.end) < 0;
}

function getMaybeNonNullInInstruction(
  value: InstructionValue,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
): Pinned<ReactiveScopeDependency> | null {
  switch (value.kind) {
    case InstructionValueKind.PropertyLoad: {
      const object = value.object;
      const reactiveScopeDependency = temporaries.get(object.identifier);
      return reactiveScopeDependency !== null
        ? reactiveScopeDependency.clone()
        : new ReactiveScopeDependency(object.identifier, object.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), object.loc);
    }
    case InstructionValueKind.Destructure: {
      const val = value.value;
      const reactiveScopeDependency = temporaries.get(val.identifier);
      return reactiveScopeDependency !== null ? reactiveScopeDependency.clone() : null;
    }
    case InstructionValueKind.ComputedLoad: {
      const reactiveScopeDependency = temporaries.get(value.object.identifier);
      return reactiveScopeDependency !== null ? reactiveScopeDependency.clone() : null;
    }
    default:
      return null;
  }
}

/**
 * Corresponds to TS `getAssumedInvokedFunctions`.
 * Returns the set of LoweredFunction FunctionIds that are assumed to be invoked.
 * The `temporaries` map is shared across recursive calls (matching TS behavior where
 * the same Map is passed to recursive invocations for inner functions).
 */
function getAssumedInvokedFunctions(func: Pinned<HirFunction>, env: Pinned<Environment>): HashSet<FunctionId, typeof OfFunctionId> {
  const temporaries = pinned(IdMap.new<[FunctionId, Pinned<HashSet<FunctionId, typeof OfFunctionId>>]>());
  return getAssumedInvokedFunctionsImpl(func, env, temporaries);
}

function getAssumedInvokedFunctionsImpl(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  temporaries: Pinned<IdMap<IdentifierId, [FunctionId, Pinned<HashSet<FunctionId, typeof OfFunctionId>>]>>,
): HashSet<FunctionId, typeof OfFunctionId> {
  if (!env.hasStack()) return HashSet.default2(OfFunctionId);
  const hoistable = pinned(HashSet.default2<FunctionId, typeof OfFunctionId>(OfFunctionId));
  // Step 1: Collect identifier to function expression mappings
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.FunctionExpression: {
          const loweredFunc = x.loweredFunc;
          temporaries.insert(instr.lvalue.identifier, [loweredFunc.func, HashSet.default2(OfFunctionId)]);
          break;
        }
        case InstructionValueKind.StoreLocal: {
          const { value: val, lvalue } = x;
          const functionId = temporaries.get(val.identifier);
          if (functionId !== null) {
            const entry: [FunctionId, Pinned<HashSet<FunctionId, typeof OfFunctionId>>] = [functionId[0], pinned(functionId[1].clone())];
            temporaries.insert(lvalue.place.identifier, entry);
          }
          break;
        }
        case InstructionValueKind.LoadLocal: {
          const functionId = temporaries.get(x.place.identifier);
          if (functionId !== null) {
            const entry: [FunctionId, Pinned<HashSet<FunctionId, typeof OfFunctionId>>] = [functionId[0], pinned(functionId[1].clone())];
            temporaries.insert(instr.lvalue.identifier, entry);
          }
          break;
        }
      }
    }
  }
  // Step 2: Forward pass to analyze assumed function calls
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const funcEntriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count2 = Math.min(keys.length, funcEntriesValues.length);
  for (let i = 0; i < count2; i++) {
    const block = funcEntriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.CallExpression: {
          const { callee, args } = x;
          const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
          let result: HookKind | null | undefined;
          try {
            result = env.getHookKindForType(calleeTy);
          } catch (e) {
            if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
            result = undefined;
          }
          const maybeHook = result !== undefined ? result : null;
          const entry = temporaries.get(callee.identifier);
          if (entry !== null) {
            // Direct calls
            hoistable.insert(entry[0]);
          } else if (maybeHook !== null) {
            // Assume arguments to all hooks are safe to invoke
            for (const arg of args.all()) {
              if (arg.kind === PlaceOrSpreadKind.Place) {
                const entry = temporaries.get(arg.value.identifier);
                if (entry !== null) hoistable.insert(entry[0]);
              }
            }
          }
          break;
        }
        case InstructionValueKind.JsxExpression: {
          const { props, children } = x;
          // Assume JSX attributes and children are safe to invoke
          for (const prop of props.all()) {
            if (prop.kind === JsxAttributeKind.Attribute) {
              const entry = temporaries.get(prop.place.identifier);
              if (entry !== null) hoistable.insert(entry[0]);
            }
          }
          if (children !== null) {
            for (const item of children.all()) {
              const entry = temporaries.get(item.identifier);
              if (entry !== null) hoistable.insert(entry[0]);
            }
          }
          break;
        }
        case InstructionValueKind.JsxFragment:
          for (const item of x.children.all()) {
            const entry = temporaries.get(item.identifier);
            if (entry !== null) hoistable.insert(entry[0]);
          }
          break;
        case InstructionValueKind.FunctionExpression: {
          const loweredFunc = x.loweredFunc;
          // Recursively traverse into other function expressions
          // TS passes the shared temporaries map to the recursive call
          const innerFunc = env.functions.room[loweredFunc.func];
          const lambdasCalled = pinned(getAssumedInvokedFunctionsImpl(innerFunc, env, temporaries));
          const at = temporaries.index.position(instr.lvalue.identifier);
          if (at !== null) {
            reversePart(lambdasCalled.all.room, 0, lambdasCalled.all.length);
            const iterator: Pinned<IntoIter<FunctionId>> = new IntoIter<FunctionId>(lambdasCalled.all.moved());
            while (iterator.reversed.length > 0) {
              const called = iterator.reversed.pop();
              temporaries.values.room[at][1].insert(called);
            }
          }
          break;
        }
      }
    }
    // Assume directly returned functions are safe to call
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) {
      const entry = temporaries.get(terminal.value.identifier);
      if (entry !== null) hoistable.insert(entry[0]);
    }
  }
  // Step 3: Propagate assumed-invoked status through mayInvoke chains
  let changed: boolean = true;
  while (changed) {
    changed = false;
    // Two-phase: collect then insert
    const toAdd = pinned(new Vec<u32>());
    const all = temporaries.index.keys.all();
    const hashSets = temporaries.values.all();
    const count = Math.min(all.length, hashSets.length);
    for (let i = 0; i < count; i++) {
      const [funcId, mayInvoke] = hashSets[i];
      if (hoistable.has(funcId)) {
        const iterator: Pinned<Iter<FunctionId>> = new Iter<FunctionId>(mayInvoke.all.all(), 0);
        for (;;) {
          const called = iterator.next();
          if (called === null) break;
          if (!hoistable.has(called)) toAdd.push(called);
        }
      }
    }
    for (const id of toAdd.all()) {
      changed = true;
      hoistable.insert(id);
    }
    if (!changed) break;
  }
  return hoistable.moved();
}

function collectNonNullsInBlocks(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  ctx: CollectHoistableContext,
  registry: Pinned<PropertyPathRegistry>,
): IdMap<BlockId, Pinned<BlockInfo>, Records<BlockInfo>> {
  if (!env.hasStack()) return IdMap.default2_2();
  // Known non-null identifiers (e.g. component props)
  const knownNonNull = pinned(NodeSet.default());
  if (func.fnType === ReactFunctionType.Component && func.params.length !== 0) {
    const x = func.params.room[0];
    if (x.kind === ParamPatternKind.Place) {
      const place = x.value;
      const nodeIdx = registry.getOrCreateIdentifier(place.identifier, true, place.loc);
      knownNonNull.insert(nodeIdx);
    }
  }
  const nodes = pinned(IdMap.new_2<Pinned<BlockInfo>>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    const assumed = pinned(knownNonNull.clone());
    // Check hoistable from optionals
    const optionalChain2 = ctx.hoistableFromOptionals.get(blockId);
    if (optionalChain2 !== null) {
      const nodeIdx = registry.getOrCreateProperty(optionalChain2);
      assumed.insert(nodeIdx);
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const path = getMaybeNonNullInInstruction(instr.value, ctx.temporaries);
      if (path !== null) {
        const pathIdent = path.identifier;
        if (isImmutableAtInstr(pathIdent, instr.id, env, ctx)) {
          const nodeIdx = registry.getOrCreateProperty(path);
          assumed.insert(nodeIdx);
        }
      }
      // Handle StartMemoize deps for enablePreserveExistingMemoizationGuarantees
      if (env.enablePreserveExistingMemoizationGuarantees) {
        const x = instr.value;
        if (x.kind === InstructionValueKind.StartMemoize && x.deps !== null) {
          for (const dep of x.deps.all()) {
            const root = dep.root;
            if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
              const val = root.value;
              if (!isImmutableAtInstr(val.identifier, instr.id, env, ctx)) continue;
              const end = dep.path.length;
              for (let i2 = 0; i2 < end; i2++) {
                if (dep.path.room[i2].optional) break;
                const subDep = pinned(
                  new ReactiveScopeDependency(
                    val.identifier,
                    val.reactive,
                    astAllocVecFromSlice_DependencyPathEntry(subarray(dep.path.room, 0, i2)),
                    dep.loc,
                  ),
                );
                const nodeIdx = registry.getOrCreateProperty(subDep);
                assumed.insert(nodeIdx);
              }
            }
          }
        }
      }
      // Handle assumed-invoked inner functions
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression) {
        const loweredFunc = x.loweredFunc;
        if (ctx.assumedInvokedFns.has(loweredFunc.func)) {
          const innerFunc = env.functions.room[loweredFunc.func];
          // Build nested fn immutable context
          let nestedFnImmutableContext: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>;
          if (ctx.nestedFnImmutableContext !== null) {
            // Already in a nested fn context, use existing
            nestedFnImmutableContext = ctx.nestedFnImmutableContext.clone();
          } else {
            const places = innerFunc.context.all();
            const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
            for (const place of places) {
              if (!isImmutableAtInstr(place.identifier, instr.id, env, ctx)) continue;
              set.insert(place.identifier);
            }
            nestedFnImmutableContext = set;
          }
          const innerAssumed = pinned(getAssumedInvokedFunctions(innerFunc, env));
          const innerCtx: CollectHoistableContext = new CollectHoistableContext(
            ctx.temporaries,
            /* knownImmutableIdentifiers */ HashSet.default2(OfIdentifierId),
            ctx.hoistableFromOptionals,
            nestedFnImmutableContext,
            /* assumedInvokedFns */ innerAssumed,
          );
          const innerNodes = pinned(collectNonNullsInBlocks(innerFunc, env, innerCtx, registry));
          // Propagate non-null from inner function
          const innerWorking = pinned(propagateNonNull(innerFunc, innerNodes, registry));
          // Get hoistables from inner function's entry block (after propagation)
          const innerEntry = innerFunc.body.entry;
          const innerSet = innerWorking.get(innerEntry);
          if (innerSet !== null) assumed.unionWith(innerSet);
        }
      }
    }
    nodes.insert_2<Pinned<BlockInfo>>(blockId, new BlockInfo(assumed.moved()));
  }
  return nodes.moved();
}

/**
 * Recursive DFS propagation of non-null information through the CFG.
 * Uses 'active'/'done' state tracking to correctly handle cycles (backedges in loops).
 *
 * Port of TS `propagateNonNull` which uses `recursivelyPropagateNonNull`.
 * Key insight: when computing the intersection of neighbor sets, only include
 * neighbors that are 'done' (not 'active'). Active neighbors are part of a cycle
 * and should be filtered out, allowing non-null info to propagate through non-cyclic paths.
 */
function propagateNonNull(
  func: Pinned<HirFunction>,
  nodes: Pinned<IdMap<BlockId, Pinned<BlockInfo>, Records<BlockInfo>>>,
  registry: Pinned<PropertyPathRegistry>,
): IdMap<BlockId, Pinned<NodeSet>, Records<NodeSet>> {
  const blockIds = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const blockId of blockIds) {
    if (top === null || orderOf(blockId, top) < 0) {
      best = blockId;
      top = blockId;
    }
  }
  for (const part of entriesValues) {
    for (const item of part.preds.keys<true, Vec<true>, true>()) {
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
  }
  const first = best ?? 0;
  // BlockIds are environment-wide; the dense vectors are for the range of this function's.
  const funcEntriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let best2: u32 | null = null;
  let top2: u32 | null = null;
  for (const blockId of blockIds) {
    if (top2 === null || orderOf(blockId, top2) >= 0) {
      best2 = blockId;
      top2 = blockId;
    }
  }
  for (const part of funcEntriesValues) {
    for (const item of part.preds.keys<true, Vec<true>, true>()) {
      if (top2 === null || orderOf(item, top2) >= 0) {
        best2 = item;
        top2 = item;
      }
    }
  }
  const vecLen = best2 !== null ? ((best2 - first) >>> 0) + 1 : 0;
  // Build successor map, each list in sorted BlockId order, matching the TS
  // Set<BlockId> insertion order (blocks are created in ascending BlockId order).
  const edges = pinned(roomy<[usize, u32]>(blockIds.length * 2));
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues2 = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues2.length);
  for (let i = 0; i < count; i++) {
    const blockId = keys[i];
    const block = entriesValues2[i];
    for (const pred of block.preds.keys<true, Vec<true>, true>()) edges.push([(pred - first) >>> 0, blockId]);
  }
  sortPart(edges.room, 0, edges.length, (x, y) => {
    return orderOf(x[0], y[0]) || blockIdCmp(x[1], y[1]);
  });
  const successorStarts = pinned(vecOf(filled<usize>(vecLen + 1, 0)));
  const all = edges.all();
  for (const [pred] of all) successorStarts.room[pred + 1]++;
  for (let index = 0; index < vecLen; index++) successorStarts.room[index + 1] += successorStarts.room[index];
  const edgesAll = edges.all();
  const successors = pinned(new Vec<u32>());
  successors.reserve(edgesAll.length);
  for (const item of edgesAll) successors.push(item[1]);
  // Clone nodes into mutable working set.
  const graph = pinned(
    new NonNullPropagation(
      func,
      first,
      successorStarts.moved(),
      successors.moved(),
      /* working */ vecOf<Pinned<NodeSet> | null>(madeTimes(vecLen, (): Pinned<NodeSet> | null => null)),
      vecOf(filled(vecLen, null)),
    ),
  );
  const nodesAll = nodes.index.keys.all();
  const blockInfos = nodes.values.all();
  const count2 = Math.min(nodesAll.length, blockInfos.length);
  for (let i = 0; i < count2; i++) {
    const k = nodesAll[i];
    const v = blockInfos[i];
    graph.working.room[(k - first) >>> 0] = pinned(v.assumedNonNullObjects.clone());
  }
  // Upstream gives the function up after 100 rounds. It ends by itself: no path is made but by taking
  // a `?.` out of one, and a block that has lost a path for one with fewer never keeps it again.
  for (;;) {
    let changed: boolean = false;
    // Forward pass (using predecessors)
    graph.traversalState.room.fill(null, 0, graph.traversalState.length);
    for (const blockId of blockIds) {
      const more = graph.recursivelyPropagate(blockId, PropagationDirection.Forward, registry);
      changed ||= more;
    }
    // Backward pass (using successors)
    graph.traversalState.room.fill(null, 0, graph.traversalState.length);
    for (let i = blockIds.length - 1; i >= 0; i--) {
      const blockId = blockIds[i];
      const more = graph.recursivelyPropagate(blockId, PropagationDirection.Backward, registry);
      changed ||= more;
    }
    if (!changed) break;
  }
  const result = pinned(IdMap.new_2<Pinned<NodeSet>>());
  for (const id of blockIds) {
    const at = (id - first) >>> 0;
    const graphSet = graph.working.room[at];
    graph.working.room[at] = null;
    if (graphSet !== null) result.insert_2<Pinned<NodeSet>>(id, graphSet);
  }
  return result.moved();
}

const enum TraversalState {
  Active,
  Done,
}

const enum PropagationDirection {
  Forward,
  Backward,
}

/** The vectors are indexed by `NonNullPropagation.indexOf`. */
class NonNullPropagation implements Value {
  constructor(
    readonly func: Pinned<HirFunction>,
    readonly first: u32,
    /** Where the successors of each block start in `successors`, and the end of the last. */
    readonly successorStarts: Inline<Pinned<Vec<usize>>>,
    readonly successors: Inline<Pinned<Vec<BlockId>>>,
    readonly working: Inline<Pinned<Vec<Pinned<NodeSet> | null>>>,
    readonly traversalState: Inline<Pinned<Vec<TraversalState | null>>>,
  ) {}

  indexOf(this: Pinned<NonNullPropagation>, id: BlockId): usize {
    return (id - this.first) >>> 0;
  }

  recursivelyPropagate(
    this: Pinned<NonNullPropagation>,
    nodeId: BlockId,
    direction: PropagationDirection,
    registry: Pinned<PropertyPathRegistry>,
  ): boolean {
    // Avoid re-visiting computed or currently active nodes
    const index = this.indexOf(nodeId);
    if (this.traversalState.room[index] !== null) return false;
    this.traversalState.room[index] = TraversalState.Active;
    // (node, how many of its neighbors were looked at)
    const stack = pinned(roomy<[u32, usize]>(16));
    stack.push([nodeId, 0]);
    let changed: boolean = false;
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const nodeId = stack.room[last][0];
      const all = this.neighborsOf(nodeId, direction);
      const at = stack.room[last][1];
      if (at < all.length) {
        const neighbor = all[at];
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const neighborIndex = this.indexOf(neighbor);
        if (this.traversalState.room[neighborIndex] === null) {
          this.traversalState.room[neighborIndex] = TraversalState.Active;
          stack.push([neighbor, 0]);
        }
        continue;
      }
      const more = this.propagateFromNeighbors(nodeId, direction, registry);
      changed ||= more;
      if (stack.length > 0) stack.pop();
    }
    return changed;
  }

  neighborsOf(this: Pinned<NonNullPropagation>, nodeId: BlockId, direction: PropagationDirection): Lasting<BlockId[]> {
    if (direction === PropagationDirection.Backward) {
      const index = this.indexOf(nodeId);
      return subarray(this.successors.room, this.successorStarts.room[index], this.successorStarts.room[index + 1]);
    }
    const basicBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      this.func.body.blocks,
      nodeId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    const blockIds: Lasting<BlockId[]> = basicBlock !== null ? basicBlock.preds.keys<true, Vec<true>, true>() : [];
    return blockIds;
  }

  propagateFromNeighbors(
    this: Pinned<NonNullPropagation>,
    nodeId: BlockId,
    direction: PropagationDirection,
    registry: Pinned<PropertyPathRegistry>,
  ): boolean {
    // Compute intersection of 'done' neighbors only (filter out 'active' = cycle nodes)
    let left = this.neighborsOf(nodeId, direction);
    let found: Pinned<NodeSet> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const indexOf = this.indexOf(left2[0]);
      if (this.traversalState.room[indexOf] !== TraversalState.Done) continue;
      const set2 = this.working.room[indexOf];
      if (set2 === null) continue;
      found = set2;
      break;
    }
    const merged = found !== null ? pinned(found.clone()) : pinned(NodeSet.default());
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const indexOf = this.indexOf(left2[0]);
      if (this.traversalState.room[indexOf] !== TraversalState.Done) continue;
      const set2 = this.working.room[indexOf];
      if (set2 === null) continue;
      merged.intersectWith(set2);
    }
    const index = this.indexOf(nodeId);
    const old = this.working.room[index];
    this.working.room[index] = null;
    const prevObjects = old ?? pinned(NodeSet.default());
    merged.unionWith(prevObjects);
    reduceMaybeOptionalChains(merged, registry);
    // Compare with previous value — can't just check size due to reduce_maybe_optional_chains
    const changed = !prevObjects.equals(merged);
    this.working.room[index] = merged;
    this.traversalState.room[index] = TraversalState.Done;
    return changed;
  }
}

function collectHoistableAndPropagate(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
  hoistableFromOptionals: Pinned<IdMap<BlockId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
): [Pinned<IdMap<BlockId, Pinned<NodeSet>, Records<NodeSet>>>, Pinned<PropertyPathRegistry>] {
  const registry = pinned(PropertyPathRegistry.new());
  const assumedInvokedFns = pinned(getAssumedInvokedFunctions(func, env));
  let knownImmutableIdentifiers: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>;
  if (func.fnType === ReactFunctionType.Component || (func.fnType as ReactFunctionType) === ReactFunctionType.Hook) {
    const all = func.params.all();
    const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
    for (const value of all) {
      const identifierId = value.kind === ParamPatternKind.Place ? value.value.identifier : null;
      if (identifierId === null) continue;
      set.insert(identifierId);
    }
    knownImmutableIdentifiers = set;
  } else {
    knownImmutableIdentifiers = HashSet.default2(OfIdentifierId);
  }
  const ctx = new CollectHoistableContext(
    temporaries,
    knownImmutableIdentifiers,
    hoistableFromOptionals,
    /* nestedFnImmutableContext */ null,
    assumedInvokedFns,
  );
  const nodes = pinned(collectNonNullsInBlocks(func, env, ctx, registry));
  const working = pinned(propagateNonNull(func, nodes, registry));
  return [working, registry];
}

const enum PropertyAccessType {
  OptionalAccess,
  UnconditionalAccess,
  OptionalDependency,
  UnconditionalDependency,
}

function isOptionalAccess(access: PropertyAccessType): boolean {
  "use inline";
  if (access === PropertyAccessType.OptionalAccess || access === PropertyAccessType.OptionalDependency) return true;
  return false;
}

function isDependencyAccess(access: PropertyAccessType): boolean {
  "use inline";
  if (access === PropertyAccessType.OptionalDependency || access === PropertyAccessType.UnconditionalDependency) return true;
  return false;
}

function mergeAccess(a: PropertyAccessType, b: PropertyAccessType): PropertyAccessType {
  const isUnconditional = !(isOptionalAccess(a) && isOptionalAccess(b));
  const isDep = isDependencyAccess(a) || isDependencyAccess(b);
  if (isUnconditional && isDep) return PropertyAccessType.UnconditionalDependency;
  if (isUnconditional && !isDep) return PropertyAccessType.UnconditionalAccess;
  if (!isUnconditional && isDep) return PropertyAccessType.OptionalDependency;
  return PropertyAccessType.OptionalAccess;
}

const enum HoistableAccessType {
  Optional,
  NonNull,
}

class HoistableNode implements Value {
  constructor(
    readonly properties: Inline<Pinned<HashMap<PropertyLiteral, Pinned<HoistableNodeEntry>, typeof OfPropertyLiteral>>>,
    readonly accessType: HoistableAccessType,
  ) {}
}

class HoistableNodeEntry implements Value {
  constructor(readonly node: Inline<Pinned<HoistableNode>>) {}
}

export class DependencyNode implements Value {
  constructor(
    readonly properties: Inline<Pinned<ArrayHashMap<PropertyLiteral, Pinned<DependencyNodeEntry>>>>,
    public accessType: PropertyAccessType,
    readonly loc: SourceLocation | null,
  ) {}
}

export class DependencyNodeEntry implements Value {
  constructor(readonly node: Inline<Pinned<DependencyNode>>) {}
}

class ReactiveScopeDependencyTreeHIR implements Value {
  constructor(
    readonly hoistableRoots: Inline<Pinned<IdMap<IdentifierId, [Pinned<HoistableNode>, boolean]>>>,
    readonly depRoots: Inline<Pinned<IdMap<IdentifierId, [Pinned<DependencyNode>, boolean]>>>,
  ) {}

  moved(): ReactiveScopeDependencyTreeHIR {
    return new ReactiveScopeDependencyTreeHIR(this.hoistableRoots.moved(), this.depRoots.moved());
  }

  become(this: Pinned<ReactiveScopeDependencyTreeHIR>, other: ReactiveScopeDependencyTreeHIR): void {
    this.hoistableRoots.become(other.hoistableRoots);
    this.depRoots.become(other.depRoots);
  }

  static new(hoistableObjects: Lasting<Pinned<ReactiveScopeDependency>[]>, env: Pinned<Environment>): ReactiveScopeDependencyTreeHIR {
    const hoistableRoots: Gc<Ref<Pinned<IdMap<IdentifierId, [Pinned<HoistableNode>, boolean]>>>> = new Ref<
      Pinned<IdMap<IdentifierId, [Pinned<HoistableNode>, boolean]>>
    >(IdMap.new());
    // Sort hoistable objects so that entries with optional first path come
    // before non-optional ones. This matches the TS behavior where
    // hoistableFromOptionals entries are inserted into the JS Set before
    // instruction-based entries, and the first insertion determines the
    // root access type.
    const sortedDeps = pinned(vecOf(hoistableObjects.slice()));
    mergeSortSliceBy(sortedDeps.all(), (a, b) => {
      const aOptional = a.path.length !== 0 && a.path.room[0].optional;
      const bOptional = b.path.length !== 0 && b.path.room[0].optional;
      return bitOf(bOptional) - bitOf(aOptional);
    });
    for (const dep of sortedDeps.all()) {
      const self = hoistableRoots.value.entry(dep.identifier);
      const at = self.at;
      let at2: usize;
      if (at !== null) {
        at2 = at;
      } else {
        const accessType = dep.path.length !== 0 && dep.path.room[0].optional ? HoistableAccessType.Optional : HoistableAccessType.NonNull;
        self.map.values.push([new HoistableNode(HashMap.default2(OfPropertyLiteral), accessType), dep.reactive]);
        at2 = self.map.index.push(self.key);
      }
      let curr = self.map.values.room[at2][0];
      const end = dep.path.length;
      for (let i = 0; i < end; i++) {
        const accessType =
          i + 1 < dep.path.length && dep.path.room[i + 1].optional ? HoistableAccessType.Optional : HoistableAccessType.NonNull;
        const entry: Entry<
          PropertyLiteral,
          Pinned<HoistableNodeEntry>,
          VacantEntry<PropertyLiteral, Pinned<HoistableNodeEntry>>
        > = curr.properties.entry(dep.path.room[i].property);
        let entry2: Pinned<HoistableNodeEntry>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          entry2 = it.rows.values.room[it.at];
        } else {
          entry2 = entry.value.insert(new HoistableNodeEntry(new HoistableNode(HashMap.default2(OfPropertyLiteral), accessType)));
        }
        curr = entry2.node;
      }
    }
    return new ReactiveScopeDependencyTreeHIR(
      hoistableRoots.value.moved(),
      newIndexMap(idMapIdentifierIdDependencyNodeAndBoolAstAllocDefault_Default),
    );
  }

  addDependency(this: Pinned<ReactiveScopeDependencyTreeHIR>, dep: Pinned<ReactiveScopeDependency>, env: Pinned<Environment>): void {
    const self = indexMapEntry<IdentifierId, [Pinned<DependencyNode>, boolean], IdMap<IdentifierId, [Pinned<DependencyNode>, boolean]>>(
      this.depRoots,
      dep.identifier,
    );
    const self2 = self.map.entry(self.key);
    const at = self2.at;
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      self2.map.values.push([
        new DependencyNode(
          newIndexMap(arrayHashMapPropertyLiteralBoxDependencyNodeEntryAutoContextAstAllocDefault_Default),
          PropertyAccessType.UnconditionalAccess,
          dep.loc,
        ),
        dep.reactive,
      ]);
      at2 = self2.map.index.push(self2.key);
    }
    let depCursor = self2.map.values.room[at2][0];
    const hoistableCursorRoot = this.hoistableRoots.get(dep.identifier);
    const hoistableNode = hoistableCursorRoot !== null ? hoistableCursorRoot[0] : null;
    let hoistablePtr = hoistableNode;
    for (const item of dep.path.all()) {
      let nextHoistable: Pinned<HoistableNode> | null;
      let accessType: PropertyAccessType;
      if (item.optional) {
        const h = hoistablePtr;
        if (h !== null) {
          const equalsPropertyLiteral2 = h.properties.lookUp(item.property);
          nextHoistable = equalsPropertyLiteral2 !== undefined ? equalsPropertyLiteral2.node : null;
        } else {
          nextHoistable = null;
        }
        if (hoistablePtr !== null && hoistablePtr.accessType === HoistableAccessType.NonNull) {
          accessType = PropertyAccessType.UnconditionalAccess;
        } else {
          accessType = PropertyAccessType.OptionalAccess;
        }
      } else if (hoistablePtr !== null && hoistablePtr.accessType === HoistableAccessType.NonNull) {
        const h: Pinned<HoistableNode> | null = hoistablePtr;
        if (h !== null) {
          const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
          propertyLiteralHash_1255(item.property, state);
          const equalsPropertyLiteral2: usize | null = h.properties.rows.places.find(state.finish(), i =>
            equalsPropertyLiteral(h.properties.rows.keys.room[i], item.property),
          );
          nextHoistable = equalsPropertyLiteral2 !== null ? h.properties.rows.values.room[equalsPropertyLiteral2].node : null;
        } else {
          nextHoistable = null;
        }
        accessType = PropertyAccessType.UnconditionalAccess;
      } else {
        // Break: truncate dependency
        break;
      }
      // make_or_merge_property
      const child = indexMapEntry<PropertyLiteral, Pinned<DependencyNodeEntry>, ArrayHashMap<PropertyLiteral, Pinned<DependencyNodeEntry>>>(
        depCursor.properties,
        item.property,
      ).orInsertWith(
        () =>
          new DependencyNodeEntry(
            new DependencyNode(
              newIndexMap(arrayHashMapPropertyLiteralBoxDependencyNodeEntryAutoContextAstAllocDefault_Default),
              accessType,
              item.loc,
            ),
          ),
        autoContextHash_PropertyLiteral,
        autoContextEql_PropertyLiteral,
      );
      child.node.accessType = mergeAccess(child.node.accessType, accessType);
      depCursor = child.node;
      hoistablePtr = nextHoistable;
    }
    // Mark final node as dependency
    depCursor.accessType = mergeAccess(depCursor.accessType, PropertyAccessType.OptionalDependency);
  }

  deriveMinimalDependencies(this: Pinned<ReactiveScopeDependencyTreeHIR>, env: Pinned<Environment>): Records<ReactiveScopeDependency> {
    const results = pinned(new Records<ReactiveScopeDependency>());
    const all = this.depRoots.keys<
      [Pinned<DependencyNode>, boolean],
      Vec<[Pinned<DependencyNode>, boolean]>,
      [Pinned<DependencyNode>, boolean]
    >();
    const entriesValues = this.depRoots.entriesValues<
      [Pinned<DependencyNode>, boolean],
      Vec<[Pinned<DependencyNode>, boolean]>,
      [Pinned<DependencyNode>, boolean]
    >();
    const count = Math.min(all.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const entriesValue = entriesValues[i];
      const rootId = all[i];
      const [rootNode, reactive] = entriesValue;
      collectMinimalDepsInSubtree(env, rootNode, reactive, rootId, [], results);
    }
    return results.moved();
  }
}

function collectMinimalDepsInSubtree(
  env: Pinned<Environment>,
  node: Pinned<DependencyNode>,
  reactive: boolean,
  rootId: IdentifierId,
  path: Lasting<DependencyPathEntry[]>,
  results: Pinned<Records<ReactiveScopeDependency>>,
): void {
  if (!env.hasStack()) return;
  if (isDependencyAccess(node.accessType)) {
    results.push(new ReactiveScopeDependency(/* identifier */ rootId, reactive, astAllocVecFromSlice_DependencyPathEntry(path), node.loc));
    return;
  }
  const all = arrayHashMapKeys(node.properties);
  const dependencyNodeEntrys = arrayHashMapValues(node.properties);
  const count = Math.min(all.length, dependencyNodeEntrys.length);
  for (let i = 0; i < count; i++) {
    const childName = all[i];
    const childEntry = dependencyNodeEntrys[i];
    const newPath = pinned(recordsOver(recordsMade(path.length, i2 => pinned(path[i2].clone()))));
    newPath.push(new DependencyPathEntry(childName, isOptionalAccess(childEntry.node.accessType), childEntry.node.loc));
    collectMinimalDepsInSubtree(env, childEntry.node, reactive, rootId, newPath.all(), results);
  }
}

/** A declaration record: instruction id + scope stack at declaration time. */
class Decl implements Value {
  constructor(
    readonly id: EvaluationOrder,
    readonly scopeStack: Pinned<Rc<Lasting<ScopeId[]>, Lasting<ScopeId[]>>>,
  ) {}

  clone(): Decl {
    return new Decl(this.id, Rc.another(this.scopeStack.it));
  }
}

/** Context for dependency collection. */
class DependencyCollectionContext implements Value {
  constructor(
    readonly declarations: Inline<Pinned<IdMap<DeclarationId, Decl>>>,
    readonly reassignments: Inline<Pinned<IdMap<IdentifierId, Decl>>>,
    readonly scopeStack: Inline<Pinned<Vec<ScopeId>>>,
    /** Made for the first declaration since `scopeStack` changed. */
    public scopeStackCopy: Pinned<Rc<Lasting<ScopeId[]>, Lasting<ScopeId[]>>> | null,
    readonly depStack: Inline<Pinned<Vec<Pinned<Records<ReactiveScopeDependency>>>>>,
    readonly deps: Inline<Pinned<IdMap<ScopeId, Pinned<Records<ReactiveScopeDependency>>>>>,
    readonly temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
    readonly processedInstrsInOptional: Pinned<HashSet<ProcessedInstr, typeof OfProcessedInstr>>,
    public innerFnContext: EvaluationOrder | null,
  ) {}

  static new(
    temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
    processedInstrsInOptional: Pinned<HashSet<ProcessedInstr, typeof OfProcessedInstr>>,
  ): DependencyCollectionContext {
    "use inline";
    return new DependencyCollectionContext(
      /* declarations */ IdMap.new(),
      /* reassignments */ IdMap.new(),
      /* scopeStack */ new Vec<u32>(),
      /* scopeStackCopy */ null,
      /* depStack */ new Vec<Pinned<Records<ReactiveScopeDependency>>>(),
      /* deps */ newIndexMap<IdMap<ScopeId, Pinned<Records<ReactiveScopeDependency>>>>(
        idMapScopeIdVecReactiveScopeDependencyAstAllocDefault_Default,
      ),
      temporaries,
      processedInstrsInOptional,
      /* innerFnContext */ null,
    );
  }

  enterScope(this: Pinned<DependencyCollectionContext>, scopeId: ScopeId): void {
    "use inline";
    this.depStack.push(new Records<ReactiveScopeDependency>());
    this.scopeStack.push(scopeId);
    this.scopeStackCopy = null;
  }

  exitScope(this: Pinned<DependencyCollectionContext>, scopeId: ScopeId, pruned: boolean, env: Pinned<Environment>): void {
    let scopedDeps: Pinned<Records<ReactiveScopeDependency>>;
    try {
      const reactiveScopeDependencys = this.depStack.length > 0 ? this.depStack.pop() : null;
      if (reactiveScopeDependencys === null)
        throw new ThrownCompilerError(coldInvariant("[PropagateScopeDeps]: Unexpected scope mismatch", null, null));
      scopedDeps = reactiveScopeDependencys;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    if (this.scopeStack.length > 0) this.scopeStack.pop();
    this.scopeStackCopy = null;
    // Propagate dependencies upward
    for (const scopedDep of scopedDeps.all()) {
      if (this.checkValidDependency(scopedDep, env)) {
        const last = this.depStack.length - 1;
        if (this.depStack.length > 0) {
          const top = this.depStack.room[last];
          top.push(scopedDep.clone());
        }
      }
    }
    if (!pruned) this.deps.insert(scopeId, scopedDeps);
  }

  /** Not in upstream (facebook/react#37224): a scope gives back a variable on a path that did not assign it too. */
  visitPhi(this: Pinned<DependencyCollectionContext>, phi: Pinned<Phi>, beforeBlock: EvaluationOrder, env: Pinned<Environment>): void {
    for (const item of phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>()) {
      // What is not declared yet comes from a loop back edge, later in the scope.
      if (this.temporaries.containsKey(item.identifier) || this.reassignments.containsKey(item.identifier)) this.visitOperand(item, env);
    }
    // Codegen reads a dependency by name before the scope, where the variable does not hold this phi yet.
    this.declare(phi.place.identifier, beforeBlock, env);
  }

  currentScope(this: Pinned<DependencyCollectionContext>): ScopeId | null {
    "use inline";
    return this.scopeStack.length > 0 ? this.scopeStack.room[this.scopeStack.length - 1] : null;
  }

  declare(this: Pinned<DependencyCollectionContext>, identifierId: IdentifierId, id: EvaluationOrder, env: Pinned<Environment>): void {
    if (this.innerFnContext !== null) return;
    if (this.scopeStackCopy === null) {
      const list = pinned(vecCopied(this.scopeStack.all()));
      this.scopeStackCopy = Rc.of<Lasting<ScopeId[]>, Lasting<ScopeId[]>>(list.all());
    }
    const scopeStack = this.scopeStackCopy;
    const decl = new Decl(id, Rc.another(scopeStack.it));
    const declId = env.identifiers.room[identifierId].declarationId;
    if (!this.declarations.containsKey(declId)) this.declarations.insert(declId, decl.clone());
    this.reassignments.insert(identifierId, decl);
  }

  hasDeclared(this: Pinned<DependencyCollectionContext>, identifierId: IdentifierId, env: Pinned<Environment>): boolean {
    "use inline";
    const declId = env.identifiers.room[identifierId].declarationId;
    return this.declarations.containsKey(declId);
  }

  checkValidDependency(this: Pinned<DependencyCollectionContext>, dep: Pinned<ReactiveScopeDependency>, env: Pinned<Environment>): boolean {
    return this.checkValidDependencyOf(this.currentScope(), dep, env);
  }

  checkValidDependencyOf(
    this: Pinned<DependencyCollectionContext>,
    scope: ScopeId | null,
    dep: Pinned<ReactiveScopeDependency>,
    env: Pinned<Environment>,
  ): boolean {
    // Ref value is not a valid dep
    const ty = env.types.room[env.identifiers.room[dep.identifier].type_];
    if (isRefValueType(ty)) return false;
    // Object methods are not deps
    if (ty.kind === TypeCase.ObjectMethod) return false;
    const ident = env.identifiers.room[dep.identifier];
    const currentDeclaration = this.reassignments.get(dep.identifier) ?? this.declarations.get(ident.declarationId);
    if (scope !== null && currentDeclaration !== null) {
      const scopeRangeStart = env.scopes.room[scope].range.start;
      return evaluationOrderCmp(currentDeclaration.id, scopeRangeStart) < 0;
    }
    return false;
  }

  visitOperand(this: Pinned<DependencyCollectionContext>, place: Pinned<Place>, env: Pinned<Environment>): void {
    const reactiveScopeDependency = this.temporaries.get(place.identifier);
    const dep =
      reactiveScopeDependency !== null
        ? pinned(reactiveScopeDependency.clone())
        : pinned(new ReactiveScopeDependency(place.identifier, place.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), place.loc));
    this.visitDependency(dep, env);
  }

  /** The variable that the operand is read from, without the path. */
  visitOperandRoot(this: Pinned<DependencyCollectionContext>, place: Pinned<Place>, env: Pinned<Environment>): void {
    const resolved = this.temporaries.get(place.identifier);
    const dep = pinned(
      new ReactiveScopeDependency(
        resolved !== null ? resolved.identifier : place.identifier,
        resolved !== null ? resolved.reactive : place.reactive,
        astAllocVec2<Pinned<DependencyPathEntry>>(),
        resolved !== null ? resolved.loc : place.loc,
      ),
    );
    this.visitDependency(dep, env);
  }

  visitProperty(
    this: Pinned<DependencyCollectionContext>,
    object: Pinned<Place>,
    property: PropertyLiteral,
    optional: boolean,
    loc: SourceLocation | null,
    env: Pinned<Environment>,
  ): void {
    "use inline";
    const dep = pinned(getProperty(object, property, optional, loc, this.temporaries, env));
    this.visitDependency(dep, env);
  }

  /** A value used after its declaring scope ends is an output of that scope. */
  declareOutsideOriginalScope(this: Pinned<DependencyCollectionContext>, identifier: IdentifierId, env: Pinned<Environment>): void {
    const declId = env.identifiers.room[identifier].declarationId;
    const originalDecl = this.declarations.get(declId);
    if (originalDecl === null) return;
    if (originalDecl.scopeStack.it.value.length === 0) return;
    const origScopeId = originalDecl.scopeStack.it.value[originalDecl.scopeStack.it.value.length - 1];
    for (const scopeId of originalDecl.scopeStack.it.value) {
      if (this.scopeStack.all().includes(scopeId)) continue;
      const scope = env.scopes.room[scopeId];
      const alreadyDeclared = scope.declarations.all().some(([, d]) => {
        return env.identifiers.room[d.identifier].declarationId === declId;
      });
      if (!alreadyDeclared) {
        const newDecl: ReactiveScopeDeclaration = new ReactiveScopeDeclaration(identifier, origScopeId);
        env.scopes.room[scopeId].declarations.push([identifier, newDecl]);
      }
    }
  }

  visitDependency(this: Pinned<DependencyCollectionContext>, dep: Pinned<ReactiveScopeDependency>, env: Pinned<Environment>): void {
    this.declareOutsideOriginalScope(dep.identifier, env);
    // Handle ref.current access
    let useRefType = isUseRefType(env.types.room[env.identifiers.room[dep.identifier].type_]);
    if (useRefType) {
      let x: boolean | null;
      if (dep.path.length > 0) {
        const p = dep.path.room[0];
        const property = p.property;
        x = property.kind === PropertyLiteralKind.String && storeStrEq_267(property.value, letters("current"));
      } else {
        x = null;
      }
      useRefType = x ?? false;
    }
    const dep2 = useRefType
      ? pinned(new ReactiveScopeDependency(dep.identifier, dep.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), dep.loc))
      : dep;
    if (this.checkValidDependency(dep2, env)) {
      const last = this.depStack.length - 1;
      if (this.depStack.length > 0) {
        const top = this.depStack.room[last];
        top.push(dep2);
      }
    }
  }

  visitReassignment(this: Pinned<DependencyCollectionContext>, place: Pinned<Place>, env: Pinned<Environment>): void {
    // Not in upstream: a store that dead_code_elimination.rs retains can be in a later scope.
    this.declareOutsideOriginalScope(place.identifier, env);
    // Upstream asks the innermost scope alone. A scope around it that is not run again then leaves the variable unset.
    const end = this.scopeStack.length;
    for (let index = 0; index < end; index++) {
      const currentScope = this.scopeStack.room[index];
      const scope = env.scopes.room[currentScope];
      const already = scope.reassignments
        .all()
        .some(x => env.identifiers.room[x].declarationId === env.identifiers.room[place.identifier].declarationId);
      if (
        !already &&
        this.checkValidDependencyOf(
          currentScope,
          new ReactiveScopeDependency(place.identifier, place.reactive, astAllocVec2<Pinned<DependencyPathEntry>>(), place.loc),
          env,
        )
      )
        env.scopes.room[currentScope].reassignments.push(place.identifier);
    }
  }

  isDeferredDependencyInstr(this: Pinned<DependencyCollectionContext>, instr: Pinned<Instruction>): boolean {
    return (
      this.processedInstrsInOptional.has({ kind: ProcessedInstrKind.Instruction, value: instr.lvalue.identifier }) ||
      this.temporaries.containsKey(instr.lvalue.identifier)
    );
  }

  isDeferredDependencyTerminal(this: Pinned<DependencyCollectionContext>, blockId: BlockId): boolean {
    return this.processedInstrsInOptional.has({ kind: ProcessedInstrKind.Terminal, value: blockId });
  }
}

/**
 * Recursively visit an inner function's blocks, processing all instructions
 * including nested FunctionExpressions. This mirrors the TS pattern of
 * `context.enterInnerFn(instr, () => handleFunction(innerFn))`.
 */
function visitInnerFunctionBlocks(funcId: FunctionId, ctx: Pinned<DependencyCollectionContext>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  const semanticOnly = findSemanticOnlyCaughtInstructions(env.functions.room[funcId], env);
  // Nothing looks at the function itself through `env` while it is visited.
  const func = env.functions.room[funcId];
  env.functions.room[funcId] = placeholderFunction();
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const innerBid = all[i];
    const block = entriesValues[i];
    for (const phi of block.phis.all()) {
      for (const item of phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>()) {
        const maybeOptional = ctx.temporaries.get(item.identifier);
        if (maybeOptional !== null) ctx.visitDependency(maybeOptional.clone(), env);
      }
    }
    for (const iid of block.instructions.all()) {
      const innerInstr = func.instructions.room[iid];
      const x = innerInstr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        // Recursively visit nested function expressions
        ctx.declare(innerInstr.lvalue.identifier, innerInstr.id, env);
        visitInnerFunctionBlocks(loweredFunc.func, ctx, env);
      } else {
        const isSemanticOnly = semanticOnly !== null && semanticOnly.room[iid];
        handleInstruction(innerInstr, isSemanticOnly, ctx, env);
      }
    }
    if (!ctx.isDeferredDependencyTerminal(innerBid)) {
      const iterator = pinned(terminalOperands(block.terminal));
      for (let op = iterator.next(); op !== null; op = iterator.next()) ctx.visitOperand(op, env);
    }
  }
  env.functions.room[funcId] = func;
}

/** For what is not a function: the callers visit those. */
function handleInstruction(
  instr: Pinned<Instruction>,
  isSemanticOnly: boolean,
  ctx: Pinned<DependencyCollectionContext>,
  env: Pinned<Environment>,
): void {
  const id = instr.id;
  ctx.declare(instr.lvalue.identifier, id, env);
  if (isSemanticOnly) {
    // See `findSemanticOnlyCaughtInstructions`.
    const iterator = pinned(operands(instr.value, []));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) ctx.visitOperandRoot(operand, env);
    return;
  }
  if (ctx.isDeferredDependencyInstr(instr)) return;
  const x = instr.value;
  let val: Pinned<Place>;
  let lvalue: Pinned<Place>;
  let lvalue2: Pinned<LValue>;
  arm2: {
    switch (x.kind) {
      case InstructionValueKind.PropertyLoad:
        ctx.visitProperty(x.object, x.property, false, x.loc, env);
        return;
      case InstructionValueKind.StoreLocal: {
        const { value: val, lvalue } = x;
        ctx.visitOperand(val, env);
        if (lvalue.kind === InstructionKind.Reassign) ctx.visitReassignment(lvalue.place, env);
        ctx.declare(lvalue.place.identifier, id, env);
        return;
      }
      case InstructionValueKind.PrefixUpdate: {
        const { value: val2, lvalue: lvalue2 } = x;
        val = val2;
        lvalue = lvalue2;
        break;
      }
      case InstructionValueKind.PostfixUpdate: {
        const { value: val2, lvalue: lvalue2 } = x;
        val = val2;
        lvalue = lvalue2;
        break;
      }
      case InstructionValueKind.DeclareLocal:
        lvalue2 = x.lvalue;
        break arm2;
      case InstructionValueKind.DeclareContext:
        lvalue2 = x.lvalue;
        break arm2;
      case InstructionValueKind.Destructure: {
        const { value: val, lvalue } = x;
        // Not in upstream, where `a++` is not an output of its scope: a render that reuses the scope loses it.
        ctx.visitOperand(val, env);
        const iterator = pinned(patternOperands(lvalue.pattern));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
          if (lvalue.kind === InstructionKind.Reassign) ctx.visitReassignment(operand, env);
          ctx.declare(operand.identifier, id, env);
        }
        return;
      }
      case InstructionValueKind.StoreContext: {
        const { lvalue, value: val } = x;
        if (!ctx.hasDeclared(lvalue.place.identifier, env) || lvalue.kind !== InstructionKind.Reassign)
          ctx.declare(lvalue.place.identifier, id, env);
        // Visit all operands (lvalue.place AND value)
        ctx.visitOperand(lvalue.place, env);
        ctx.visitOperand(val, env);
        return;
      }
      default: {
        // Visit all value operands
        const iterator = pinned(operands(instr.value, []));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) ctx.visitOperand(operand, env);
        return;
      }
    }
    ctx.visitOperand(val, env);
    ctx.visitReassignment(lvalue, env);
    ctx.declare(lvalue.identifier, id, env);
    return;
  }
  if (instructionKindUnhoisted(lvalue2.kind) === null) ctx.declare(lvalue2.place.identifier, id, env);
}

function collectDependencies(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ReactiveScopeDependency>, Records<ReactiveScopeDependency>>>,
  processedInstrsInOptional: Pinned<HashSet<ProcessedInstr, typeof OfProcessedInstr>>,
): IdMap<ScopeId, Pinned<Records<ReactiveScopeDependency>>> {
  const semanticOnly = findSemanticOnlyCaughtInstructions(func, env);
  const ctx = pinned(DependencyCollectionContext.new(temporaries, processedInstrsInOptional));
  // Declare params
  for (const param of func.params.all()) {
    if (param.kind === ParamPatternKind.Place) {
      const place = param.value;
      ctx.declare(place.identifier, 0, env);
    } else {
      const spread = param.value;
      ctx.declare(spread.place.identifier, 0, env);
    }
  }
  const traversal = pinned(ScopeBlockTraversal.new());
  handleFunctionDeps(func, env, semanticOnly !== null ? semanticOnly.all() : null, ctx, traversal);
  return ctx.deps.moved();
}

function handleFunctionDeps(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  semanticOnly: Lasting<boolean[]> | null,
  ctx: Pinned<DependencyCollectionContext>,
  traversal: Pinned<ScopeBlockTraversal>,
): void {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    // Record scopes
    traversal.recordScopes(block);
    const scopeBlockInfo = traversal.blockInfos.get(blockId);
    if (scopeBlockInfo !== null && scopeBlockInfo.kind === ScopeBlockInfoKind.Begin) {
      ctx.enterScope(scopeBlockInfo.scope);
    } else if (scopeBlockInfo !== null && scopeBlockInfo.kind === ScopeBlockInfoKind.End) {
      ctx.exitScope(scopeBlockInfo.scope, scopeBlockInfo.pruned, env);
    }
    // Record phi operands
    if (block.phis.length !== 0) {
      const first =
        block.instructions.length > 0 ? func.instructions.room[block.instructions.room[0]].id : terminalEvaluationOrder(block.terminal);
      // A scope starts at the id of its terminal, and the phis of the block of that terminal are before it.
      const beforeBlock = Math.max(first - 1, 0);
      for (const phi of block.phis.all()) ctx.visitPhi(phi, beforeBlock, env);
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        ctx.declare(instr.lvalue.identifier, instr.id, env);
        // Recursively visit inner function
        const innerFuncId = loweredFunc.func;
        const prevInner = ctx.innerFnContext;
        if (ctx.innerFnContext === null) ctx.innerFnContext = instr.id;
        visitInnerFunctionBlocks(innerFuncId, ctx, env);
        ctx.innerFnContext = prevInner;
      } else {
        const isSemanticOnly = semanticOnly !== null && semanticOnly[instrId];
        handleInstruction(instr, isSemanticOnly, ctx, env);
      }
    }
    // Terminal operands
    if (!ctx.isDeferredDependencyTerminal(blockId)) {
      const iterator = pinned(terminalOperands(block.terminal));
      for (let op = iterator.next(); op !== null; op = iterator.next()) ctx.visitOperand(op, env);
    }
  }
}

class OfNodeSet {
  static hashOne(self: Pinned<NodeSet>): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Pinned<NodeSet>, other: Pinned<NodeSet>): boolean {
    "use inline";
    return self.eq(other);
  }
}

class OfProcessedInstr {
  static hashOne(self: ProcessedInstr): u64 {
    "use inline";
    return partsHashOne<ProcessedInstr>(self, processedInstrHash_418);
  }

  static eq(self: ProcessedInstr, other: ProcessedInstr): boolean {
    "use inline";
    return processedInstrEq(self, other);
  }
}

// From src/react_compiler/inference/propagate_scope_dependencies_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
//
// Ported from TypeScript:
// - `src/HIR/PropagateScopeDependenciesHIR.ts`
// - `src/HIR/CollectOptionalChainDependencies.ts`
// - `src/HIR/CollectHoistablePropertyLoads.ts`
// - `src/HIR/DeriveMinimalDependenciesHIR.ts`
// Caught throws: https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License).
