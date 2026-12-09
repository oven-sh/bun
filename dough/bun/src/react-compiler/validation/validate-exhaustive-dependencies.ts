"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Records, areSameRecords, recordsMade, recordsOver, roomyRecords } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, int, letters, subarray } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { astAllocVec2 } from "../../bun-alloc/index.ts";
import { localeCompare } from "../../bun-core/string/immutable/icu-collation.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import { OfU32, OfUsize } from "../../common/manuals.ts";
import { ownPosition } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  type CompilerDiagnosticDetail,
  CompilerDiagnosticDetailKind,
  CompilerSuggestion,
  CompilerSuggestionOperation,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldInvariant,
  errorCategoryFmt,
  invariant,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { ExhaustiveEffectDepsMode } from "../hir/environment-config.ts";
import { IdBitSet, IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  DependencyPathEntry,
  Effect,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  InstructionKind,
  InstructionValueKind,
  type LoweredFunction,
  ManualMemoDependency,
  type ManualMemoDependencyRoot,
  ManualMemoDependencyRootKind,
  type NonLocalBinding,
  Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  type PropertyLiteral,
  PropertyLiteralKind,
  TerminalKind,
  type Type,
  TypeCase,
  equalsPropertyLiteral,
  identifierNameValue,
  instructionValueLoc,
  paramPatternPlace,
  placeOrSpreadPlace,
  propertyLiteralFmt,
  withHasInvalidDepsOfInstructionValue,
} from "../hir/index.ts";
import { lvalues, operands, terminalOperands, valueLvalues } from "../hir/visitors.ts";
import { indexMapGet } from "../index.ts";
import { nestedTooDeeply, threadHasStack } from "../lowering/index.ts";

function cloneInferredDependency(inferredDependency: InferredDependency): InferredDependency {
  switch (inferredDependency.kind) {
    case InferredDependencyKind.Local:
      return {
        kind: InferredDependencyKind.Local,
        identifier: inferredDependency.identifier,
        path: pinned(recordsOver(recordsMade(inferredDependency.path.length, i => pinned(inferredDependency.path.room[i].clone())))),
        context: inferredDependency.context,
        loc: inferredDependency.loc,
      };
    case InferredDependencyKind.Global:
      return { kind: InferredDependencyKind.Global, binding: inferredDependency.binding };
  }
}

function cloneTemporary(temporary: Temporary): Temporary {
  switch (temporary.kind) {
    case TemporaryKind.Local:
      return {
        kind: TemporaryKind.Local,
        identifier: temporary.identifier,
        path: pinned(recordsOver(recordsMade(temporary.path.length, i => pinned(temporary.path.room[i].clone())))),
        context: temporary.context,
        loc: temporary.loc,
      };
    case TemporaryKind.Global:
      return { kind: TemporaryKind.Global, binding: temporary.binding };
    case TemporaryKind.Aggregate:
      return {
        kind: TemporaryKind.Aggregate,
        dependencies: pinned(vecOf(temporary.dependencies.all().map(x => cloneInferredDependency(x)))),
        loc: temporary.loc,
      };
  }
}

function withLocOfTemporary(temporary: Temporary, value: SourceLocation | null): Temporary {
  switch (temporary.kind) {
    case TemporaryKind.Local:
      return { kind: TemporaryKind.Local, identifier: temporary.identifier, path: temporary.path, context: temporary.context, loc: value };
    case TemporaryKind.Aggregate:
      return { kind: TemporaryKind.Aggregate, dependencies: temporary.dependencies, loc: value };
    default:
      unreachable();
  }
}

/**
 * Port of ValidateExhaustiveDependencies.ts
 *
 * Validates that existing manual memoization is exhaustive and does not
 * have extraneous dependencies. The goal is to ensure auto-memoization
 * will not substantially change program behavior.
 *
 * Note: takes `&mut HirFunction` (deviating from the read-only validation convention)
 * because it sets `hasInvalidDeps` on StartMemoize instructions when validation
 * errors are found, so that ValidatePreservedManualMemoization can skip those blocks.
 */
export function validateExhaustiveDependencies(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const hasDependencies = hasDependenciesToValidate(func, env);
  if (!hasDependencies) {
    validateOptionalPlaces(func, env.functions.all());
    return;
  }
  const reactive = pinned(collectReactiveIdentifiers(func, env.functions.all()));
  const { validateExhaustiveMemoizationDependencies: validateMemo, validateExhaustiveEffectDependencies: validateEffect } = env.config;
  const temporaries = pinned(IdMap.new<Temporary>());
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    temporaries.insert(place.identifier, {
      kind: TemporaryKind.Local,
      identifier: place.identifier,
      path: new Records<DependencyPathEntry>(),
      context: false,
      loc: place.loc,
    });
  }
  const startMemo: Gc<Ref<StartMemoInfo | null>> = new Ref<StartMemoInfo | null>(null);
  // Callbacks struct holding the mutable state
  const callbacks: Gc<Ref<Pinned<Callbacks>>> = new Ref<Pinned<Callbacks>>(
    new Callbacks(
      startMemo,
      validateMemo,
      validateEffect,
      reactive,
      env.config.dependenciesAreSortedByBytes ? (a: Bytes, b: Bytes): int => orderOfBytes(a, b) : localeCompare,
      /* diagnostics */ new Records<CompilerDiagnostic>(),
      /* invalidMemoIds */ HashSet.default2(OfU32),
    ),
  );
  let temporary: Temporary | ThrownCompilerDiagnostic;
  try {
    const ref: Gc<Ref<Pinned<Callbacks> | null>> = new Ref<Pinned<Callbacks> | null>(callbacks.value);
    temporary = collectDependencies(func, env.identifiers.all(), env.types.all(), env.functions.all(), temporaries, ref, false);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    temporary = e;
  }
  if (temporary instanceof ThrownCompilerDiagnostic) throw temporary;
  // Set has_invalid_deps on StartMemoize instructions that had validation errors
  if (callbacks.value.invalidMemoIds.all.length !== 0) {
    for (const instr of func.instructions.all()) {
      const x = instr.value;
      if (x.kind === InstructionValueKind.StartMemoize) {
        const manualMemoId = x.manualMemoId;
        let hasInvalidDeps = x.hasInvalidDeps;
        if (callbacks.value.invalidMemoIds.find(manualMemoId) !== null) {
          hasInvalidDeps = true;
          instr.value = withHasInvalidDepsOfInstructionValue(instr.value, hasInvalidDeps);
        }
      }
    }
  }
  // Record all diagnostics on the environment
  for (const diagnostic of callbacks.value.diagnostics.all()) env.recordDiagnostic(diagnostic);
}

/** Whether the function has what the callbacks are for: manual memoization, or an effect to validate. */
function hasDependenciesToValidate(func: Pinned<HirFunction>, env: Pinned<Environment>): boolean {
  const validatesEffects = env.config.validateExhaustiveEffectDependencies !== ExhaustiveEffectDepsMode.Off;
  const all = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let found: boolean = false;
  for (const item of all) {
    const found2 = item.instructions.all().some(item2 => {
      const x = func.instructions.room[item2].value;
      if (x.kind === InstructionValueKind.StartMemoize || x.kind === InstructionValueKind.FinishMemoize) return true;
      if (x.kind === InstructionValueKind.CallExpression || x.kind === InstructionValueKind.MethodCall) {
        const callee =
          x.kind === InstructionValueKind.CallExpression
            ? x.callee
            : x.kind === InstructionValueKind.MethodCall
              ? x.property
              : unreachable();
        return validatesEffects && isEffectHook(getIdentifierType(callee.identifier, env.identifiers.all(), env.types.all()));
      }
      return false;
    });
    if (found2) {
      found = true;
      break;
    }
  }
  return found;
}

/** What is left of `collectDependencies` where nothing asks for the dependencies: what fails, in the same order. */
function validateOptionalPlaces(func: Pinned<HirFunction>, functions: Lasting<Pinned<HirFunction>[]>): void {
  if (!threadHasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  pinned(findOptionalPlaces(func));
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const x = func.instructions.room[instrId].value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        validateOptionalPlaces(functions[x.loweredFunc.func], functions);
      }
    }
  }
}

/** Info extracted from a StartMemoize instruction */
class StartMemoInfo implements Value {
  constructor(
    readonly manualMemoId: u32,
    readonly deps: Pinned<Records<ManualMemoDependency>> | null,
    readonly depsLoc: SourceLocation | null | undefined,
  ) {}
}

/** A temporary value tracked during dependency collection */
const enum TemporaryKind {
  Local,
  Global,
  Aggregate,
}
type Temporary =
  | {
      readonly kind: TemporaryKind.Local;
      readonly identifier: IdentifierId;
      readonly path: Pinned<Records<DependencyPathEntry>>;
      readonly context: boolean;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: TemporaryKind.Global; readonly binding: NonLocalBinding }
  | { readonly kind: TemporaryKind.Aggregate; readonly dependencies: Pinned<Vec<InferredDependency>>; readonly loc: SourceLocation | null };

/** An inferred dependency (Local or Global) */
const enum InferredDependencyKind {
  Local,
  Global,
}
type InferredDependency =
  | {
      readonly kind: InferredDependencyKind.Local;
      readonly identifier: IdentifierId;
      readonly path: Pinned<Records<DependencyPathEntry>>;
      readonly context: boolean;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InferredDependencyKind.Global; readonly binding: NonLocalBinding };

/** Dependency lists are small; linear dedup avoids allocating hash keys. */
function containsDep(deps: Lasting<InferredDependency[]>, dep: InferredDependency): boolean {
  return deps.some(x => isEqualTemporary(x, dep));
}

/** Callbacks for StartMemoize/FinishMemoize/Effect events */
class Callbacks implements Value {
  constructor(
    readonly startMemo: Gc<Ref<StartMemoInfo | null>>,
    readonly validateMemo: boolean,
    readonly validateEffect: ExhaustiveEffectDepsMode,
    readonly reactive: Pinned<IdBitSet<IdentifierId>>,
    readonly compare: (a: Bytes, b: Bytes) => int,
    readonly diagnostics: Inline<Pinned<Records<CompilerDiagnostic>>>,
    /** manual_memo_ids that had validation errors (to set has_invalid_deps) */
    readonly invalidMemoIds: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
  ) {}
}

function isEffectEventFunctionType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === "BuiltInEffectEventFunction") return true;
  }
  return false;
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

function effectReportMode(mode: ExhaustiveEffectDepsMode): string {
  "use inline";
  switch (mode) {
    case ExhaustiveEffectDepsMode.All:
      return "all";
    case ExhaustiveEffectDepsMode.MissingOnly:
      return "missing-only";
    case ExhaustiveEffectDepsMode.ExtraOnly:
      return "extra-only";
    default:
      unreachable();
  }
}

function isEffectHook(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    const id = ty.shapeId;
    if (id === "BuiltInUseEffectHook" || id === "BuiltInUseLayoutEffectHook" || id === "BuiltInUseInsertionEffectHook") return true;
  }
  return false;
}

function isPrimitiveType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Primitive) return true;
  return false;
}

function isUseRefType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === "BuiltInUseRefId") return true;
  }
  return false;
}

function getIdentifierType(id: IdentifierId, identifiers: Lasting<Identifier[]>, types: Lasting<Type[]>): Type {
  "use inline";
  const ident = identifiers[id];
  return types[ident.type_];
}

function getIdentifierName(id: IdentifierId, identifiers: Lasting<Identifier[]>): Bytes | null {
  "use inline";
  const identifierName = identifiers[id].name;
  return identifierName !== null ? identifierNameValue(identifierName) : null;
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

function isSubPath(subpath: Lasting<DependencyPathEntry[]>, path: Lasting<DependencyPathEntry[]>): boolean {
  let holds = subpath.length <= path.length;
  if (holds) {
    const count = Math.min(subpath.length, path.length);
    holds = allFrom(0, count, i => {
      const a = subpath[i];
      const b = path[i];
      return equalsPropertyLiteral(a.property, b.property) && a.optional === b.optional;
    });
  }
  return holds;
}

function isSubPathIgnoringOptionals(subpath: Lasting<DependencyPathEntry[]>, path: Lasting<DependencyPathEntry[]>): boolean {
  if (subpath.length > path.length) return false;
  const count = Math.min(subpath.length, path.length);
  return allFrom(0, count, i => equalsPropertyLiteral(subpath[i].property, path[i].property));
}

function collectReactiveIdentifiers(func: Pinned<HirFunction>, functions: Lasting<Pinned<HirFunction>[]>): IdBitSet<IdentifierId> {
  const reactive = pinned(IdBitSet.default<IdentifierId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const iterator = pinned(lvalues(instr));
      const iterator2 = pinned(operands(instr.value, functions));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        if (operand.reactive) reactive.insert(operand.identifier);
      }
      for (let place = iterator2.next(); place !== null; place = iterator2.next()) if (place.reactive) reactive.insert(place.identifier);
    }
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      if (operand.reactive) reactive.insert(operand.identifier);
    }
  }
  return reactive.moved();
}

function findOptionalPlaces(func: Pinned<HirFunction>): IdMap<IdentifierId, boolean> {
  const optionals = pinned(IdMap.new<boolean>());
  const visited = pinned(IdBitSet.default<BlockId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    if (visited.contains(block.id)) continue;
    // TS asserts queue.length === 0 here, but we skip the assertion
    // to avoid panicking on edge cases.
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Optional) {
      const { test, fallthrough: optionalFallthrough, optional } = terminal;
      visited.insert(block.id);
      let testBlockId: BlockId = test;
      const queue = pinned(vecOf<boolean | null>([optional]));
      outer2: for (;;) {
        const testBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          testBlockId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!;
        visited.insert(testBlock.id);
        const terminal = testBlock.terminal;
        let innerTest: BlockId;
        switch (terminal.kind) {
          case TerminalKind.Branch: {
            const { test: testPlace, consequent, fallthrough } = terminal;
            let isOptional: boolean | null;
            try {
              const x = queue.length > 0 ? queue.pop() : undefined;
              if (x === undefined)
                throw new ThrownCompilerError(coldInvariant("Expected an optional value for each optional test condition", null, null));
              isOptional = x;
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            if (isOptional !== null) optionals.insert(testPlace.identifier, isOptional);
            if (fallthrough === optionalFallthrough) {
              // Found the end of the optional chain
              const consequentBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
                func.body.blocks,
                consequent,
                ownPosition,
                idMapEntriesValues_BlockIdBasicBlock,
              )!;
              if (consequentBlock.instructions.length > 0) {
                const lastId = consequentBlock.instructions.room[consequentBlock.instructions.length - 1];
                const lastInstr = func.instructions.room[lastId];
                const x = lastInstr.value;
                if (x.kind === InstructionValueKind.StoreLocal) {
                  const value = x.value;
                  if (isOptional !== null) optionals.insert(value.identifier, isOptional);
                }
              }
              break outer2;
            }
            testBlockId = fallthrough;
            continue;
          }
          case TerminalKind.Optional: {
            const { optional: opt, test: innerTest } = terminal;
            queue.push(opt);
            testBlockId = innerTest;
            continue;
          }
          case TerminalKind.Logical:
            innerTest = terminal.test;
            break;
          case TerminalKind.Ternary:
            innerTest = terminal.test;
            break;
          case TerminalKind.Sequence:
            testBlockId = terminal.block;
            continue;
          case TerminalKind.MaybeThrow:
            testBlockId = terminal.continuation;
            continue;
          default:
            // Unexpected terminal in optional — skip rather than panic
            break outer2;
        }
        queue.push(null);
        testBlockId = innerTest;
      }
    }
  }
  return optionals.moved();
}

/** The dependencies found so far. */
class Dependencies implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<InferredDependency>>>,
    /** Not those of the outermost function outside of manual memoization: nothing reads them. */
    public isCollected: boolean,
  ) {}
}

function addDependency(dep: Temporary, dependencies: Pinned<Dependencies>, locals: Pinned<IdBitSet<IdentifierId>>): void {
  if (!dependencies.isCollected) return;
  const dependencies2 = dependencies.list;
  switch (dep.kind) {
    case TemporaryKind.Aggregate: {
      const aggDeps = dep.dependencies;
      for (const d of aggDeps.all()) addDependencyInferred(d, dependencies2, locals);
      return;
    }
    case TemporaryKind.Global: {
      const inferred: InferredDependency = { kind: InferredDependencyKind.Global, binding: dep.binding };
      if (!containsDep(dependencies2.all(), inferred)) {
        dependencies2.push(inferred);
        return;
      }
      return;
    }
    case TemporaryKind.Local: {
      const { identifier, path, context, loc } = dep;
      if (!locals.contains(identifier)) {
        const inferred: InferredDependency = {
          kind: InferredDependencyKind.Local,
          identifier,
          path: pinned(recordsOver(recordsMade(path.length, i => pinned(path.room[i].clone())))),
          context,
          loc,
        };
        if (!containsDep(dependencies2.all(), inferred)) {
          dependencies2.push(inferred);
          return;
        }
        return;
      }
      return;
    }
  }
}

function addDependencyInferred(
  dep: InferredDependency,
  dependencies: Pinned<Vec<InferredDependency>>,
  locals: Pinned<IdBitSet<IdentifierId>>,
): void {
  if (dep.kind === InferredDependencyKind.Global) {
    if (!containsDep(dependencies.all(), dep)) {
      dependencies.push(cloneInferredDependency(dep));
      return;
    }
    return;
  }
  if (!locals.contains(dep.identifier) && !containsDep(dependencies.all(), dep)) dependencies.push(cloneInferredDependency(dep));
}

function visitCandidateDependency(
  place: Pinned<Place>,
  temporaries: Pinned<IdMap<IdentifierId, Temporary>>,
  dependencies: Pinned<Dependencies>,
  locals: Pinned<IdBitSet<IdentifierId>>,
): void {
  const dep = temporaries.get(place.identifier);
  if (dep !== null) addDependency(dep, dependencies, locals);
}

function collectDependencies(
  func: Pinned<HirFunction>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
  temporaries: Pinned<IdMap<IdentifierId, Temporary>>,
  callbacks: Ref<Pinned<Callbacks> | null>,
  isFunctionExpression: boolean,
): Temporary {
  if (!threadHasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const optionals = pinned(findOptionalPlaces(func));
  let locals: Pinned<IdBitSet<IdentifierId>> = IdBitSet.default();
  if (isFunctionExpression) {
    for (const param of func.params.all()) {
      const place = paramPatternPlace(param);
      locals.insert(place.identifier);
    }
  }
  const dependencies = pinned(new Dependencies(new Vec<InferredDependency>(), isFunctionExpression));
  // Saved state for when we're inside a memo block (StartMemoize..FinishMemoize).
  // In TS, `dependencies` and `locals` are shared by reference between the main
  // collection loop and the callbacks — StartMemoize clears them, FinishMemoize
  // reads and clears them. We simulate this by saving/restoring.
  let savedDependencies: Pinned<Vec<InferredDependency>> | null = null;
  let savedLocals: Pinned<IdBitSet<IdentifierId>> | null = null;
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Process phis
    for (const phi of block.phis.all()) {
      // TS tests `deps.length`, then stores `new Set(deps)`.
      const deps = pinned(new Vec<InferredDependency>());
      let depsLen: usize = 0;
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const count = Math.min(keys.length, entriesValues.length);
      for (let i2 = 0; i2 < count; i2++) {
        const operand = entriesValues[i2];
        const dep = temporaries.get(operand.identifier);
        if (dep !== null) {
          switch (dep.kind) {
            case TemporaryKind.Aggregate: {
              const agg = dep.dependencies;
              depsLen += agg.length;
              for (const dep of agg.all()) if (!containsSameDependency(deps.all(), dep)) deps.push(cloneInferredDependency(dep));
              break;
            }
            case TemporaryKind.Local: {
              const { identifier, path, context, loc } = dep;
              depsLen++;
              const dep2: InferredDependency = {
                kind: InferredDependencyKind.Local,
                identifier,
                path: pinned(recordsOver(recordsMade(path.length, i3 => pinned(path.room[i3].clone())))),
                context,
                loc,
              };
              if (!containsSameDependency(deps.all(), dep2)) deps.push(dep2);
              break;
            }
            case TemporaryKind.Global: {
              const binding = dep.binding;
              depsLen++;
              const dep2: InferredDependency = { kind: InferredDependencyKind.Global, binding };
              if (!containsSameDependency(deps.all(), dep2)) deps.push(dep2);
              break;
            }
          }
        }
      }
      if (depsLen === 0) continue;
      if (depsLen === 1) {
        const dep = deps.room[0];
        if (dep.kind === InferredDependencyKind.Local) {
          const { identifier, path, context, loc } = dep;
          temporaries.insert(phi.place.identifier, {
            kind: TemporaryKind.Local,
            identifier,
            path: pinned(recordsOver(recordsMade(path.length, i2 => pinned(path.room[i2].clone())))),
            context,
            loc,
          });
        } else {
          const binding = dep.binding;
          temporaries.insert(phi.place.identifier, { kind: TemporaryKind.Global, binding });
        }
      } else {
        temporaries.insert(phi.place.identifier, { kind: TemporaryKind.Aggregate, dependencies: deps, loc: null });
      }
    }
    // Process instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      let place: Pinned<Place>;
      let loweredFunc: LoweredFunction;
      arm2: {
        switch (x.kind) {
          case InstructionValueKind.LoadGlobal:
            temporaries.insert(lvalueId, { kind: TemporaryKind.Global, binding: x.binding });
            continue;
          case InstructionValueKind.LoadContext:
            place = x.place;
            break;
          case InstructionValueKind.LoadLocal:
            place = x.place;
            break;
          case InstructionValueKind.DeclareLocal: {
            const declLv = x.lvalue;
            temporaries.insert(declLv.place.identifier, {
              kind: TemporaryKind.Local,
              identifier: declLv.place.identifier,
              path: new Records<DependencyPathEntry>(),
              context: false,
              loc: declLv.place.loc,
            });
            locals.insert(declLv.place.identifier);
            continue;
          }
          case InstructionValueKind.StoreLocal: {
            const { lvalue: storeLv, value: storeVal } = x;
            const hasName = identifiers[storeLv.place.identifier].name !== null;
            if (!hasName) {
              // Unnamed: propagate temporary
              const temporary = temporaries.get(storeVal.identifier);
              if (temporary !== null) {
                const temp = cloneTemporary(temporary);
                temporaries.insert(storeLv.place.identifier, temp);
              }
            } else {
              // Named: visit the value and create a new local
              visitCandidateDependency(storeVal, temporaries, dependencies, locals);
              if (storeLv.kind !== InstructionKind.Reassign) {
                temporaries.insert(storeLv.place.identifier, {
                  kind: TemporaryKind.Local,
                  identifier: storeLv.place.identifier,
                  path: new Records<DependencyPathEntry>(),
                  context: false,
                  loc: storeLv.place.loc,
                });
                locals.insert(storeLv.place.identifier);
              }
            }
            continue;
          }
          case InstructionValueKind.DeclareContext: {
            const declLv = x.lvalue;
            temporaries.insert(declLv.place.identifier, {
              kind: TemporaryKind.Local,
              identifier: declLv.place.identifier,
              path: new Records<DependencyPathEntry>(),
              context: true,
              loc: declLv.place.loc,
            });
            // Upstream leaves this out, and takes a variable that a closure in the
            // callback reads before its declaration for a dependency of the callback.
            locals.insert(declLv.place.identifier);
            continue;
          }
          case InstructionValueKind.StoreContext: {
            const { lvalue: storeLv, value: storeVal } = x;
            visitCandidateDependency(storeVal, temporaries, dependencies, locals);
            if (storeLv.kind !== InstructionKind.Reassign) {
              temporaries.insert(storeLv.place.identifier, {
                kind: TemporaryKind.Local,
                identifier: storeLv.place.identifier,
                path: new Records<DependencyPathEntry>(),
                context: true,
                loc: storeLv.place.loc,
              });
              locals.insert(storeLv.place.identifier);
            }
            continue;
          }
          case InstructionValueKind.Destructure: {
            const { value: destrVal, lvalue: destrLv } = x;
            visitCandidateDependency(destrVal, temporaries, dependencies, locals);
            if (destrLv.kind !== InstructionKind.Reassign) {
              const iterator = pinned(valueLvalues(instr.value));
              for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
                temporaries.insert(operand.identifier, {
                  kind: TemporaryKind.Local,
                  identifier: operand.identifier,
                  path: new Records<DependencyPathEntry>(),
                  context: false,
                  loc: operand.loc,
                });
                locals.insert(operand.identifier);
              }
            }
            continue;
          }
          case InstructionValueKind.PropertyLoad: {
            const { object, property } = x;
            const isNumeric = property.kind === PropertyLiteralKind.Number;
            // Number properties or ref.current: visit the object directly
            const isRefCurrent =
              isUseRefType(getIdentifierType(object.identifier, identifiers, types)) &&
              holdsFor(
                property,
                propertyLiteral =>
                  propertyLiteral.kind === PropertyLiteralKind.String && storeStrEq_267(propertyLiteral.value, letters("current")),
              );
            if (isNumeric || isRefCurrent) {
              visitCandidateDependency(object, temporaries, dependencies, locals);
            } else {
              // Extend path
              const temporary = temporaries.get(object.identifier);
              if (temporary !== null && temporary.kind === TemporaryKind.Local) {
                const { identifier, path, context } = temporary;
                const x = optionals.get(object.identifier);
                const optional = x !== null && x;
                const newPath = pinned(roomyRecords<DependencyPathEntry>(path.length + 1));
                for (const item of path.all()) newPath.push(item.clone());
                newPath.push(new DependencyPathEntry(property, optional, instructionValueLoc(instr.value)));
                temporaries.insert(lvalueId, {
                  kind: TemporaryKind.Local,
                  identifier,
                  path: newPath,
                  context,
                  loc: instructionValueLoc(instr.value),
                });
              }
            }
            continue;
          }
          case InstructionValueKind.FunctionExpression:
            loweredFunc = x.loweredFunc;
            break arm2;
          case InstructionValueKind.ObjectMethod:
            loweredFunc = x.loweredFunc;
            break arm2;
          case InstructionValueKind.StartMemoize: {
            const { manualMemoId, deps, depsLoc } = x;
            const cb = callbacks.value;
            if (cb !== null) {
              // onStartMemoize — mirrors TS behavior of clearing dependencies and locals
              cb.startMemo.value = new StartMemoInfo(
                manualMemoId,
                deps !== null ? recordsOver(recordsMade(deps.length, i2 => pinned(deps.room[i2].clone()))) : null,
                depsLoc,
              );
              // Save current state and clear, matching TS which clears the shared
              // dependencies/locals sets on StartMemoize
              savedDependencies = pinned(dependencies.list.taken());
              dependencies.isCollected = true;
              const old = locals;
              locals = IdBitSet.default();
              savedLocals = old;
            }
            continue;
          }
          case InstructionValueKind.FinishMemoize: {
            const { manualMemoId, decl } = x;
            const cb = callbacks.value;
            if (cb !== null) {
              // onFinishMemoize — mirrors TS behavior
              const to = cb.startMemo;
              const sm = to.value;
              to.value = null;
              if (sm !== null) {
                invariant(sm.manualMemoId === manualMemoId, "Found FinishMemoize without corresponding StartMemoize");
                if (cb.validateMemo) {
                  // Visit the decl to add it as a dependency candidate
                  // (matches TS: visitCandidateDependency(value.decl, ...))
                  visitCandidateDependency(decl, temporaries, dependencies, locals);
                  // Use ALL dependencies collected since StartMemoize cleared the set.
                  // This matches TS: `const inferred = Array.from(dependencies)`
                  const inferred = pinned(vecOf(dependencies.list.all().map(x => cloneInferredDependency(x))));
                  const deps = sm.deps;
                  const depsLoc = sm.depsLoc;
                  const diagnostic = validateDependencies(
                    inferred,
                    (deps ?? pinned(astAllocVec2<Pinned<ManualMemoDependency>>())).all(),
                    cb.reactive,
                    cb.compare,
                    depsLoc !== undefined ? depsLoc : null,
                    ErrorCategory.MemoDependencies,
                    "all",
                    identifiers,
                    types,
                  );
                  if (diagnostic !== null) {
                    cb.diagnostics.push(diagnostic);
                    cb.invalidMemoIds.insert(sm.manualMemoId);
                  }
                }
                // Restore saved state (matching TS: dependencies.clear(), locals.clear())
                // We restore instead of just clearing because we need the outer deps back
                const saved = savedDependencies;
                savedDependencies = null;
                if (saved !== null) {
                  // Merge current memo-block deps into the restored outer deps
                  const memoDeps = pinned(dependencies.list.moved());
                  dependencies.list.become(saved);
                  const old = savedLocals;
                  savedLocals = null;
                  locals = old ?? pinned(IdBitSet.default<IdentifierId>());
                  // Add memo deps to outer deps (they're still valid outer deps)
                  for (const d of memoDeps.all()) if (!containsDep(dependencies.list.all(), d)) dependencies.list.push(d);
                  dependencies.isCollected = false;
                }
              }
            }
            continue;
          }
          case InstructionValueKind.ArrayExpression: {
            const loc = x.loc;
            const arrayDeps = pinned(new Dependencies(new Vec<InferredDependency>(), true));
            const emptyLocals = pinned(IdBitSet.default<IdentifierId>());
            // Visit all operands except for MethodCall's property
            const iterator = pinned(operands(instr.value, functions));
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              // Visit with empty locals for manual deps
              visitCandidateDependency(operand, temporaries, arrayDeps, emptyLocals);
              // Visit normally
              visitCandidateDependency(operand, temporaries, dependencies, locals);
            }
            temporaries.insert(lvalueId, { kind: TemporaryKind.Aggregate, dependencies: arrayDeps.list, loc });
            continue;
          }
          case InstructionValueKind.CallExpression: {
            const { callee, args } = x;
            // Check if this is an effect hook call
            // Check if this is an effect hook call
            const cb = callbacks.value;
            if (cb !== null) {
              const calleeTy = getIdentifierType(callee.identifier, identifiers, types);
              if (isEffectHook(calleeTy) && cb.validateEffect !== ExhaustiveEffectDepsMode.Off) {
                if (args.length >= 2) {
                  const x = args.room[0];
                  const fnArg = x.kind === PlaceOrSpreadKind.Place ? x.value : null;
                  const argsX = args.room[1];
                  const depsArg = argsX.kind === PlaceOrSpreadKind.Place ? argsX.value : null;
                  if (fnArg !== null && depsArg !== null) {
                    const temporary = temporaries.get(fnArg.identifier);
                    const fnDeps = temporary !== null ? cloneTemporary(temporary) : null;
                    const temporariesTemporary = temporaries.get(depsArg.identifier);
                    const manualDeps = temporariesTemporary !== null ? cloneTemporary(temporariesTemporary) : null;
                    if (
                      fnDeps !== null &&
                      fnDeps.kind === TemporaryKind.Aggregate &&
                      manualDeps !== null &&
                      manualDeps.kind === TemporaryKind.Aggregate
                    ) {
                      const fnDepList = fnDeps.dependencies;
                      const { dependencies: manualDepList, loc: manualLoc } = manualDeps;
                      const reportMode = effectReportMode(cb.validateEffect);
                      // Convert manual deps to ManualMemoDependency format
                      const inferredDependencys = manualDepList.all();
                      const manualMemoDeps = pinned(new Records<ManualMemoDependency>());
                      manualMemoDeps.reserve(inferredDependencys.length);
                      for (const inferredDependency of inferredDependencys) {
                        let manualMemoDependency: Pinned<ManualMemoDependency>;
                        if (inferredDependency.kind === InferredDependencyKind.Local) {
                          const { identifier, path, loc } = inferredDependency;
                          const root: ManualMemoDependencyRoot = {
                            kind: ManualMemoDependencyRootKind.NamedLocal,
                            value: new Place(identifier, Effect.Read, cb.reactive.contains(identifier), loc),
                            constant: false,
                          };
                          const dependencyPathEntrys = path.all();
                          const records = pinned(new Records<DependencyPathEntry>());
                          records.reserve(dependencyPathEntrys.length);
                          for (const dependencyPathEntry of dependencyPathEntrys) records.push(dependencyPathEntry.clone());
                          manualMemoDependency = new ManualMemoDependency(root, records.moved(), loc);
                        } else {
                          manualMemoDependency = new ManualMemoDependency(
                            { kind: ManualMemoDependencyRootKind.Global, identifierName: inferredDependency.binding.getName() },
                            astAllocVec2<Pinned<DependencyPathEntry>>(),
                            null,
                          );
                        }
                        manualMemoDeps.push(manualMemoDependency);
                      }
                      const diagnostic = validateDependencies(
                        fnDepList,
                        manualMemoDeps.all(),
                        cb.reactive,
                        cb.compare,
                        manualLoc,
                        ErrorCategory.EffectExhaustiveDependencies,
                        reportMode,
                        identifiers,
                        types,
                      );
                      if (diagnostic !== null) cb.diagnostics.push(diagnostic);
                    }
                  }
                }
              }
            }
            const iterator = pinned(operands(instr.value, functions));
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              visitCandidateDependency(operand, temporaries, dependencies, locals);
            }
            continue;
          }
          case InstructionValueKind.MethodCall: {
            const { receiver, property, args } = x;
            const cb = callbacks.value;
            if (cb !== null) {
              const propTy = getIdentifierType(property.identifier, identifiers, types);
              if (isEffectHook(propTy) && (cb.validateEffect as ExhaustiveEffectDepsMode) !== ExhaustiveEffectDepsMode.Off) {
                if (args.length >= 2) {
                  const x = args.room[0] as PlaceOrSpread;
                  const fnArg = x.kind === PlaceOrSpreadKind.Place ? x.value : null;
                  const argsX = args.room[1] as PlaceOrSpread;
                  const depsArg = argsX.kind === PlaceOrSpreadKind.Place ? argsX.value : null;
                  if (fnArg !== null && depsArg !== null) {
                    const temporary = temporaries.get(fnArg.identifier);
                    const fnDeps = temporary !== null ? cloneTemporary(temporary) : null;
                    const temporariesTemporary = temporaries.get(depsArg.identifier);
                    const manualDeps = temporariesTemporary !== null ? cloneTemporary(temporariesTemporary) : null;
                    if (
                      fnDeps !== null &&
                      fnDeps.kind === TemporaryKind.Aggregate &&
                      manualDeps !== null &&
                      manualDeps.kind === TemporaryKind.Aggregate
                    ) {
                      const fnDepList = fnDeps.dependencies;
                      const { dependencies: manualDepList, loc: manualLoc } = manualDeps;
                      const reportMode = effectReportMode(cb.validateEffect);
                      const inferredDependencys = manualDepList.all();
                      const manualMemoDeps = pinned(new Records<ManualMemoDependency>());
                      manualMemoDeps.reserve(inferredDependencys.length);
                      for (const inferredDependency of inferredDependencys) {
                        const inferredDependency2 = inferredDependency as InferredDependency;
                        let manualMemoDependency: Pinned<ManualMemoDependency>;
                        if (inferredDependency2.kind === InferredDependencyKind.Local) {
                          const { identifier, path, loc } = inferredDependency2;
                          const root: ManualMemoDependencyRoot = {
                            kind: ManualMemoDependencyRootKind.NamedLocal,
                            value: new Place(identifier, Effect.Read, cb.reactive.contains(identifier), loc),
                            constant: false,
                          };
                          const dependencyPathEntrys = path.all();
                          const records = pinned(new Records<DependencyPathEntry>());
                          records.reserve(dependencyPathEntrys.length);
                          for (const dependencyPathEntry of dependencyPathEntrys) records.push(dependencyPathEntry.clone());
                          manualMemoDependency = new ManualMemoDependency(root, records.moved(), loc);
                        } else {
                          manualMemoDependency = new ManualMemoDependency(
                            { kind: ManualMemoDependencyRootKind.Global, identifierName: inferredDependency2.binding.getName() },
                            astAllocVec2<Pinned<DependencyPathEntry>>(),
                            null,
                          );
                        }
                        manualMemoDeps.push(manualMemoDependency);
                      }
                      const diagnostic = validateDependencies(
                        fnDepList,
                        manualMemoDeps.all(),
                        cb.reactive,
                        cb.compare,
                        manualLoc,
                        ErrorCategory.EffectExhaustiveDependencies,
                        reportMode,
                        identifiers,
                        types,
                      );
                      if (diagnostic !== null) cb.diagnostics.push(diagnostic);
                    }
                  }
                }
              }
            }
            // Visit operands, skipping the method property itself
            visitCandidateDependency(receiver, temporaries, dependencies, locals);
            // Skip property — matches TS behavior
            for (const arg of args.all()) {
              const argPlace = placeOrSpreadPlace(arg);
              visitCandidateDependency(argPlace, temporaries, dependencies, locals);
            }
            continue;
          }
          default: {
            // Default: visit all operands
            const iterator = pinned(operands(instr.value, functions));
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              visitCandidateDependency(operand, temporaries, dependencies, locals);
            }
            // Track lvalues as locals
            const iterator2 = pinned(lvalues(instr));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
              const k = next.identifier;
              locals.insert(k);
            }
            continue;
          }
        }
        const temporary = temporaries.get(place.identifier);
        if (temporary !== null) {
          let temp = cloneTemporary(temporary);
          const x = temp;
          if (x.kind === TemporaryKind.Local) {
            let loc = x.loc;
            // Update loc to the load site
            loc = place.loc;
            temp = withLocOfTemporary(temp, loc);
          }
          temporaries.insert(lvalueId, temp);
          if (locals.contains(place.identifier)) locals.insert(lvalueId);
        }
        continue;
      }
      const innerFunc = functions[loweredFunc.func];
      const ref: Gc<Ref<Pinned<Callbacks> | null>> = new Ref<Pinned<Callbacks> | null>(null);
      const functionDeps = collectDependencies(innerFunc, identifiers, types, functions, temporaries, ref, true);
      addDependency(functionDeps, dependencies, locals);
      temporaries.insert(lvalueId, functionDeps);
    }
    // Terminal operands
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      if (optionals.containsKey(operand.identifier)) continue;
      visitCandidateDependency(operand, temporaries, dependencies, locals);
    }
  }
  return { kind: TemporaryKind.Aggregate, dependencies: pinned(dependencies.list.moved()), loc: null };
}

/** As texts, a number too: `10` is before `9`. */
function cmpPropertyLiteral(a: PropertyLiteral, b: PropertyLiteral, compare: (a: Bytes, b: Bytes) => int): int {
  if (a.kind === PropertyLiteralKind.String && b.kind === PropertyLiteralKind.String) return compare(a.value, b.value);
  return compare(bytesNear(formatted(f => propertyLiteralFmt(a, f))), bytesNear(formatted(f => propertyLiteralFmt(b, f))));
}

function validateExhaustiveDependenciesNameOf(dep: InferredDependency, identifiers: Lasting<Identifier[]>): Bytes | null {
  if (dep.kind === InferredDependencyKind.Global) return dep.binding.getName();
  return getIdentifierName(dep.identifier, identifiers);
}

function validateDependencies(
  inferred: Pinned<Vec<InferredDependency>>,
  manualDependencies: Lasting<ManualMemoDependency[]>,
  reactive: Pinned<IdBitSet<IdentifierId>>,
  compare: (a: Bytes, b: Bytes) => int,
  manualMemoLoc: SourceLocation | null,
  category: ErrorCategory,
  exhaustiveDepsReportMode: string,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): Pinned<CompilerDiagnostic> | null {
  // Sort dependencies by name and path. Upstream compares two that are not one variable by their
  // names alone. That is no order where two have one name, and a sort may panic on what is none.
  mergeSortSliceBy<InferredDependency>(inferred.all(), (a, b) => {
    const a2 = validateExhaustiveDependenciesNameOf(a, identifiers);
    const b2 = validateExhaustiveDependenciesNameOf(b, identifiers);
    let names: int;
    if (a2 !== null && b2 !== null) {
      names = compare(a2, b2);
    } else {
      const x = a2 !== null;
      const x2 = b2 !== null;
      names = bitOf(x) - bitOf(x2);
    }
    if (names !== 0) return names;
    if (a.kind === InferredDependencyKind.Global && b.kind === InferredDependencyKind.Global) return 0;
    if (a.kind === InferredDependencyKind.Global && b.kind === InferredDependencyKind.Local) return -1;
    if (a.kind === InferredDependencyKind.Local && b.kind === InferredDependencyKind.Global) return 1;
    if (!(a.kind === InferredDependencyKind.Local && b.kind === InferredDependencyKind.Local)) unreachable();
    const { identifier: aId, path: aPath } = a;
    const { identifier: bId, path: bPath } = b;
    // An optional entry first.
    const order = orderOf(aId, bId);
    const order2 = order !== 0 ? order : orderOf(aPath.length, bPath.length);
    if (order2 !== 0) return order2;
    const all = aPath.all();
    const dependencyPathEntrys = bPath.all();
    const count = Math.min(all.length, dependencyPathEntrys.length);
    const vec: Pinned<Vec<[Pinned<DependencyPathEntry>, Pinned<DependencyPathEntry>]>> = new Vec<
      [Pinned<DependencyPathEntry>, Pinned<DependencyPathEntry>]
    >();
    vec.reserve(count);
    for (let i = 0; i < count; i++) vec.push([all[i], dependencyPathEntrys[i]]);
    let left = vec.all();
    let found: int | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const [ap, bp] = left2[0];
      const order = bitOf(bp.optional) - bitOf(ap.optional);
      const item = order !== 0 ? order : cmpPropertyLiteral(ap.property, bp.property, compare);
      if (item !== 0) {
        found = item;
        break;
      }
    }
    return found ?? 0;
  });
  // Remove redundant inferred dependencies
  // retainWhere logic: keep dep[ix] only if no earlier entry is equal or a subpath prefix
  // Mirrors TS: retainWhere(inferred, (dep, ix) => {
  //   const match = inferred.findIndex(prevDep => isEqualTemporary(prevDep, dep) || ...);
  //   return match === -1 || match >= ix;
  // })
  const snapshot = pinned(vecOf(inferred.all().map(x => cloneInferredDependency(x))));
  let writeIndex: usize = 0;
  const end = snapshot.length;
  for (let ix = 0; ix < end; ix++) {
    const dep = snapshot.room[ix];
    const all = snapshot.all();
    let firstMatch: usize | null = null;
    let count = 0;
    for (const inferredDependency of all) {
      let equalTemporary = isEqualTemporary(inferredDependency, dep);
      if (!equalTemporary) {
        equalTemporary = inferredDependency.kind === InferredDependencyKind.Local && dep.kind === InferredDependencyKind.Local;
        if (equalTemporary) {
          if (inferredDependency.kind === InferredDependencyKind.Local && dep.kind === InferredDependencyKind.Local) {
            const { identifier: prevId, path: prevPath } = inferredDependency;
            const depId = dep.identifier;
            const depPath = dep.path;
            equalTemporary = prevId === depId && isSubPath(prevPath.all(), depPath.all());
          } else {
            equalTemporary = false;
          }
        }
      }
      if (equalTemporary) {
        firstMatch = count;
        break;
      }
      count++;
    }
    const keep = firstMatch === null || firstMatch >= ix;
    if (keep) {
      inferred.room[writeIndex] = cloneInferredDependency(snapshot.room[ix]);
      writeIndex++;
    }
  }
  inferred.truncate(writeIndex);
  // Validate manual deps
  // indices into manual_dependencies
  const matched = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
  const missing = pinned(new Vec<InferredDependency>());
  const extra = pinned(new Vec<Pinned<ManualMemoDependency>>());
  for (const inferredDep of inferred.all()) {
    if (inferredDep.kind === InferredDependencyKind.Global) {
      const binding = inferredDep.binding;
      for (let i = 0; i < manualDependencies.length; i++) {
        const manualDep = manualDependencies[i];
        const root = manualDep.root;
        if (root.kind === ManualMemoDependencyRootKind.Global) {
          if (isSame(root.identifierName, binding.getName())) {
            matched.insert(i);
            extra.push(manualDep);
          }
        }
      }
      continue;
    }
    const { identifier, path } = inferredDep;
    // Skip effect event functions
    const ty = getIdentifierType(identifier, identifiers, types);
    if (isEffectEventFunctionType(ty)) continue;
    let hasMatching: boolean = false;
    for (let i = 0; i < manualDependencies.length; i++) {
      const manualDep = manualDependencies[i];
      const root = manualDep.root;
      if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
        if (
          root.value.identifier === identifier &&
          (areEqualPaths(manualDep.path.all(), path.all()) || isSubPathIgnoringOptionals(manualDep.path.all(), path.all()))
        ) {
          hasMatching = true;
          matched.insert(i);
        }
      }
    }
    if (hasMatching || isOptionalDependency(identifier, reactive, identifiers, types)) continue;
    missing.push(inferredDep);
  }
  // Check for extra dependencies
  for (let i = 0; i < manualDependencies.length; i++) {
    const dep = manualDependencies[i];
    if (matched.has(i)) continue;
    const root = dep.root;
    if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
      const { constant, value } = root;
      if (constant) {
        const depTy = getIdentifierType(value.identifier, identifiers, types);
        // Constant-folded primitives: skip
        if (!value.reactive && isPrimitiveType(depTy)) continue;
      }
    }
    extra.push(dep);
  }
  // Filter based on report mode
  const filteredMissing = exhaustiveDepsReportMode === "extra-only" ? pinned(new Vec<InferredDependency>()) : missing;
  const filteredExtra = exhaustiveDepsReportMode === "missing-only" ? pinned(new Vec<Pinned<ManualMemoDependency>>()) : extra;
  if (filteredMissing.length === 0 && filteredExtra.length === 0) return null;
  // Build suggestion when we have valid index info (matches TS behavior)
  let compilerSuggestion: CompilerSuggestion | null;
  if (manualMemoLoc !== null) {
    const f = (loc: SourceLocation): CompilerSuggestion | null => {
      const startIndex = loc.start;
      if (startIndex === null) return null;
      const endIndex = loc.end;
      if (endIndex === null) return null;
      const inferredDependencys = inferred.all();
      const vec = pinned(new Vec<string>());
      for (const inferredDependency of inferredDependencys) {
        const inferredDependency2 = inferredDependency;
        if (inferredDependency2.kind !== InferredDependencyKind.Local) continue;
        const identifier = inferredDependency2.identifier;
        const ty = getIdentifierType(identifier, identifiers, types);
        if (!(!isOptionalDependency(identifier, reactive, identifiers, types) && !isEffectEventFunctionType(ty))) continue;
        vec.push(printInferredDependency(inferredDependency, identifiers));
      }
      const text = `[${vec.all().join(", ")}]`;
      return new CompilerSuggestion(
        CompilerSuggestionOperation.Replace,
        /* range */ [startIndex, endIndex],
        /* description */ "Update dependencies",
        text,
      );
    };
    compilerSuggestion = f(manualMemoLoc);
  } else {
    compilerSuggestion = null;
  }
  const suggestion = compilerSuggestion;
  const diagnostic = pinned(createDiagnostic(category, filteredMissing.all(), filteredExtra.all(), suggestion, identifiers));
  // Add detail items for missing deps
  for (const dep of filteredMissing.all()) {
    const inferredDependency = dep;
    if (inferredDependency.kind === InferredDependencyKind.Local) {
      const { identifier, loc } = inferredDependency;
      const ty = getIdentifierType(identifier, identifiers, types);
      const hint = isStableType(ty)
        ? '. Refs, setState functions, and other "stable" values generally do not need to be added as dependencies, but this variable may change over time to point to different values'
        : "";
      const depStr = printInferredDependency(dep, identifiers);
      diagnostic.details.push({ kind: CompilerDiagnosticDetailKind.Error, loc, message: `Missing dependency \`${depStr}\`${hint}` });
    }
  }
  // Add detail items for extra deps
  for (const dep of filteredExtra.all()) {
    const root = dep.root;
    if (root.kind === ManualMemoDependencyRootKind.Global) {
      const depStr = printManualMemoDependency(dep, identifiers);
      diagnostic.details.push({
        kind: CompilerDiagnosticDetailKind.Error,
        loc: dep.loc ?? manualMemoLoc,
        message: `Unnecessary dependency \`${depStr}\`. Values declared outside of a component/hook should not be listed as dependencies as the component will not re-render if they change`,
      });
    } else {
      const value = root.value;
      // Check if there's a matching inferred dep
      const matchingInferred =
        inferred.all().find(item => {
          return (
            item.kind === InferredDependencyKind.Local &&
            item.identifier === value.identifier &&
            isSubPathIgnoringOptionals(item.path.all(), dep.path.all())
          );
        }) ?? null;
      if (matchingInferred !== null) {
        if (matchingInferred.kind === InferredDependencyKind.Local) {
          const matchingTy = getIdentifierType(matchingInferred.identifier, identifiers, types);
          if (isEffectEventFunctionType(matchingTy)) {
            const depStr = printManualMemoDependency(dep, identifiers);
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: dep.loc ?? manualMemoLoc,
              message: `Functions returned from \`useEffectEvent\` must not be included in the dependency array. Remove \`${depStr}\` from the dependencies.`,
            });
          } else if (!isOptionalDependencyInferred(matchingInferred, reactive, identifiers, types)) {
            const depStr = printManualMemoDependency(dep, identifiers);
            const inferredStr = printInferredDependency(matchingInferred, identifiers);
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: dep.loc ?? manualMemoLoc,
              message: `Overly precise dependency \`${depStr}\`, use \`${inferredStr}\` instead`,
            });
          } else {
            const depStr = printManualMemoDependency(dep, identifiers);
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: dep.loc ?? manualMemoLoc,
              message: `Unnecessary dependency \`${depStr}\``,
            });
          }
        }
      } else {
        const depStr = printManualMemoDependency(dep, identifiers);
        diagnostic.details.push({
          kind: CompilerDiagnosticDetailKind.Error,
          loc: dep.loc ?? manualMemoLoc,
          message: `Unnecessary dependency \`${depStr}\``,
        });
      }
    }
  }
  // Add hint showing inferred dependencies when a suggestion was generated
  // (matches TS: only adds hint when suggestion != null, using suggestion.text)
  const suggestions = diagnostic.suggestions;
  if (suggestions !== null) {
    if (suggestions.length > 0) {
      const suggestion = suggestions.room[0];
      const text = suggestion.text;
      if (text !== null) {
        diagnostic.details.push({ kind: CompilerDiagnosticDetailKind.Hint, message: `Inferred dependencies: \`${text}\`` });
      }
    }
  }
  return diagnostic;
}

function printInferredDependency(dep: InferredDependency, identifiers: Lasting<Identifier[]>): string {
  let out: string = "";
  if (dep.kind === InferredDependencyKind.Global) {
    const binding = dep.binding;
    out = out + `${asUtf8(binding.getName())}`;
  } else {
    const { identifier, path } = dep;
    const name = getIdentifierName(identifier, identifiers) ?? letters("<unnamed>");
    out = out + `${asUtf8(name)}`;
    for (const item of path.all()) {
      out = out + `${item.optional ? "?" : ""}.${formatted(f => propertyLiteralFmt(item.property, f))}`;
    }
  }
  return out;
}

function printManualMemoDependency(dep: Pinned<ManualMemoDependency>, identifiers: Lasting<Identifier[]>): string {
  let out: string = "";
  const root = dep.root;
  const name =
    root.kind === ManualMemoDependencyRootKind.Global
      ? root.identifierName
      : (getIdentifierName(root.value.identifier, identifiers) ?? letters("<unnamed>"));
  out = out + `${asUtf8(name)}`;
  for (const item of dep.path.all()) {
    out = out + `${item.optional ? "?" : ""}.${formatted(f => propertyLiteralFmt(item.property, f))}`;
  }
  return out;
}

function isOptionalDependency(
  identifier: IdentifierId,
  reactive: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): boolean {
  if (reactive.contains(identifier)) return false;
  const ty = getIdentifierType(identifier, identifiers, types);
  return isStableType(ty) || isPrimitiveType(ty);
}

function isOptionalDependencyInferred(
  dep: InferredDependency,
  reactive: Pinned<IdBitSet<IdentifierId>>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
): boolean {
  "use inline";
  if (dep.kind === InferredDependencyKind.Local) return isOptionalDependency(dep.identifier, reactive, identifiers, types);
  return false;
}

/** Stands in for object identity in the TS `Set<InferredDependency>` of a phi. */
function isSameDependency(a: InferredDependency, b: InferredDependency): boolean {
  if (a.kind === InferredDependencyKind.Global && b.kind === InferredDependencyKind.Global) {
    const ab = a.binding;
    const bb = b.binding;
    return isSame(ab.getName(), bb.getName());
  }
  if (a.kind === InferredDependencyKind.Local && b.kind === InferredDependencyKind.Local) {
    const { identifier: aId, path: aPath, context: aContext, loc: aLoc } = a;
    const { identifier: bId, path: bPath, context: bContext, loc: bLoc } = b;
    return (
      aId === bId &&
      aContext === bContext &&
      (aLoc === null || bLoc === null ? aLoc === null && bLoc === null : aLoc.equals(bLoc)) &&
      areSameRecords(aPath.all(), bPath.all(), (x, y) => x.equals(y))
    );
  }
  return false;
}

function containsSameDependency(deps: Lasting<InferredDependency[]>, dep: InferredDependency): boolean {
  return deps.some(x => isSameDependency(x, dep));
}

function isEqualTemporary(a: InferredDependency, b: InferredDependency): boolean {
  if (a.kind === InferredDependencyKind.Global && b.kind === InferredDependencyKind.Global) {
    const ab = a.binding;
    const bb = b.binding;
    return isSame(ab.getName(), bb.getName());
  }
  if (a.kind === InferredDependencyKind.Local && b.kind === InferredDependencyKind.Local) {
    const { identifier: aId, path: aPath } = a;
    const { identifier: bId, path: bPath } = b;
    return aId === bId && areEqualPaths(aPath.all(), bPath.all());
  }
  return false;
}

function createDiagnostic(
  category: ErrorCategory,
  missing: Lasting<InferredDependency[]>,
  extra: Lasting<Pinned<ManualMemoDependency>[]>,
  suggestion: CompilerSuggestion | null,
  identifiers: Lasting<Identifier[]>,
): CompilerDiagnostic {
  const missingStr: string | null = missing.length !== 0 ? "missing" : null;
  const extraStr: string | null = extra.length !== 0 ? "extra" : null;
  let reason: string;
  let description: string;
  if (category === ErrorCategory.MemoDependencies) {
    const reasonParts = pinned(new Vec<string>());
    for (const item of [missingStr, extraStr] as const) {
      if (item === null) continue;
      reasonParts.push(item);
    }
    const reason2 = `Found ${reasonParts.all().join("/")} memoization dependencies`;
    const all: Lasting<(string | null)[]> = [
      missing.length !== 0 ? "Missing dependencies can cause a value to update less often than it should, resulting in stale UI" : null,
      extra.length !== 0
        ? "Extra dependencies can cause a value to update more often than it should, resulting in performance problems such as excessive renders or effects firing too often"
        : null,
    ];
    const descParts = pinned(new Vec<string>());
    for (const item of all) {
      if (item === null) continue;
      descParts.push(item);
    }
    const descPartsDescription = descParts.all().join(". ");
    reason = reason2;
    description = descPartsDescription;
  } else if (category === ErrorCategory.EffectExhaustiveDependencies) {
    const reasonParts = pinned(new Vec<string>());
    for (const item of [missingStr, extraStr] as const) {
      if (item === null) continue;
      reasonParts.push(item);
    }
    const reason2 = `Found ${reasonParts.all().join("/")} effect dependencies`;
    const all: Lasting<(string | null)[]> = [
      missing.length !== 0 ? "Missing dependencies can cause an effect to fire less often than it should" : null,
      extra.length !== 0
        ? "Extra dependencies can cause an effect to fire more often than it should, resulting in performance problems such as excessive renders and side effects"
        : null,
    ];
    const descParts = pinned(new Vec<string>());
    for (const item of all) {
      if (item === null) continue;
      descParts.push(item);
    }
    const descPartsDescription = descParts.all().join(". ");
    reason = reason2;
    description = descPartsDescription;
  } else {
    throw new ThrownCompilerDiagnostic(unexpectedCategoryErr(category));
  }
  return new CompilerDiagnostic(
    category,
    reason,
    description,
    /* details */ new Vec<CompilerDiagnosticDetail>(),
    suggestion !== null ? vecOf([suggestion]) : null,
  );
}

function unexpectedCategoryErr(category: ErrorCategory): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.Invariant,
    `Unexpected error category: ${formatted(f => errorCategoryFmt(category, f))}`,
    null,
  );
}
