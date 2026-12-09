"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { CallKind } from "../../ast/e.ts";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { astAllocVec, astAllocVec2, astAllocVecFromSlice } from "../../bun-alloc/index.ts";
import { ownPosition } from "../../common/traits.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  type CompilerSuggestion,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
} from "../diagnostics/index.ts";
import { createTemporaryPlace, markInstructionIds } from "../hir/cfg-utils.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  ArrayElementKind,
  type BasicBlock,
  type BlockId,
  DependencyPathEntry,
  Effect,
  type HirFunction,
  type IdentifierId,
  IdentifierNameKind,
  Instruction,
  type InstructionId,
  type InstructionValue,
  InstructionValueKind,
  ManualMemoDependency,
  ManualMemoDependencyRootKind,
  type NonLocalBinding,
  NonLocalKindTag,
  Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  PropertyLiteralKind,
  type Terminal,
  TerminalKind,
  cloneManualMemoDependencyRoot,
  instructionValueLoc,
} from "../hir/index.ts";
import { indexMapGet } from "../index.ts";

const enum ManualMemoKind {
  UseMemo,
  UseCallback,
}

class ManualMemoCallee implements Value {
  constructor(
    readonly kind: ManualMemoKind,
    /** InstructionId of the LoadGlobal or PropertyLoad that loaded the callee. */
    readonly loadInstrId: InstructionId,
  ) {}
}

class IdentifierSidemap implements Value {
  constructor(
    /** Maps identifier id -> InstructionId of FunctionExpression instructions */
    readonly functions: Inline<Pinned<IdBitSet<IdentifierId>>>,
    /** Maps identifier id -> ManualMemoCallee for useMemo/useCallback callees */
    readonly manualMemos: Inline<Pinned<IdMap<IdentifierId, ManualMemoCallee>>>,
    /** Set of identifier ids that loaded 'React' global */
    readonly react: Inline<Pinned<IdBitSet<IdentifierId>>>,
    /** Maps identifier id -> deps list info for array expressions */
    readonly maybeDepsLists: Inline<Pinned<IdMap<IdentifierId, Pinned<MaybeDepsListInfo>, Records<MaybeDepsListInfo>>>>,
    /** Maps identifier id -> ManualMemoDependency for dependency tracking */
    readonly maybeDeps: Inline<Pinned<IdMap<IdentifierId, Pinned<ManualMemoDependency>, Records<ManualMemoDependency>>>>,
    /** Set of identifier ids that are results of optional chains */
    readonly optionals: Inline<Pinned<IdBitSet<IdentifierId>>>,
  ) {}
}

class MaybeDepsListInfo implements Value {
  constructor(
    public loc: SourceLocation | null,
    readonly deps: Inline<Pinned<Records<Place>>>,
  ) {}

  moved(): MaybeDepsListInfo {
    return new MaybeDepsListInfo(this.loc, this.deps.moved());
  }

  become(this: Pinned<MaybeDepsListInfo>, other: MaybeDepsListInfo): void {
    this.loc = other.loc;
    this.deps.become(other.deps);
  }

  swapWith(this: Pinned<MaybeDepsListInfo>, other: Pinned<MaybeDepsListInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class ExtractedMemoArgs implements Value {
  constructor(
    readonly fnPlace: Pinned<Place>,
    readonly depsList: Pinned<Records<ManualMemoDependency>> | null,
    readonly depsLoc: SourceLocation | null,
  ) {}
}

/**
 * Drop manual memoization (useMemo/useCallback calls), replacing them
 * with direct invocations/references.
 */
export function dropManualMemoization(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const isValidationEnabled =
    env.validatePreserveExistingMemoizationGuarantees || env.validateNoSetStateInRender || env.enablePreserveExistingMemoizationGuarantees;
  const optionals = pinned(findOptionalPlaces(func));
  const haveManualMemo = mayHaveManualMemo(func);
  if (!haveManualMemo) return;
  const sidemap = pinned(
    new IdentifierSidemap(
      /* functions */ IdBitSet.default(),
      /* manualMemos */ IdMap.new(),
      /* react */ IdBitSet.default(),
      /* maybeDepsLists */ IdMap.new_2(),
      /* maybeDeps */ IdMap.new_2(),
      optionals.moved(),
    ),
  );
  let nextManualMemoId: u32 = 0;
  // Phase 1:
  // - Overwrite manual memoization CallExpression/MethodCall
  // - (if validation is enabled) collect manual memoization markers
  //
  // queued_inserts maps InstructionId -> new Instruction to insert after that instruction
  const queuedInserts = pinned(IdMap.new<Pinned<Instruction>>());
  const instructions = func.instructions;
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const instr = instructions.room[instrId];
      // Extract the identifier we need to look up, and whether it's a call/method
      const x = instr.value;
      const lookupId =
        x.kind === InstructionValueKind.CallExpression
          ? x.callee.identifier
          : x.kind === InstructionValueKind.MethodCall
            ? x.property.identifier
            : null;
      const manualMemo = lookupId !== null ? sidemap.manualMemos.get(lookupId) : null;
      if (manualMemo !== null) {
        const ref = new Ref<u32>(nextManualMemoId);
        processManualMemoCall(instructions.all(), env, instrId, manualMemo, sidemap, isValidationEnabled, ref, queuedInserts);
        nextManualMemoId = ref.value;
      } else {
        collectTemporaries(instr, env, instrId, sidemap);
      }
    }
  }
  // Phase 2: Insert manual memoization markers as needed
  if (!queuedInserts.isEmpty()) {
    let hasChanges: boolean = false;
    for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
      let nextInstructions: Pinned<Vec<InstructionId>> | null = null;
      const end = block.instructions.length;
      for (let i = 0; i < end; i++) {
        const instrId = block.instructions.room[i];
        const insertInstr = queuedInserts.swapRemove(instrId);
        if (insertInstr !== null) {
          if (nextInstructions === null) nextInstructions = astAllocVecFromSlice(subarray(block.instructions.room, 0, i));
          nextInstructions.push(instrId);
          // Add the new instruction to the flat table and get its InstructionId
          const newInstrId = func.instructions.length;
          func.instructions.push(insertInstr);
          nextInstructions.push(newInstrId);
        } else if (nextInstructions !== null) nextInstructions.push(instrId);
      }
      if (nextInstructions !== null) {
        block.instructions.become(nextInstructions);
        hasChanges = true;
      }
    }
    if (hasChanges) markInstructionIds(func.body, func.instructions.all());
  }
}

function processManualMemoCall(
  instructions: Lasting<Pinned<Instruction>[]>,
  env: Pinned<Environment>,
  instrId: InstructionId,
  manualMemo: ManualMemoCallee,
  sidemap: Pinned<IdentifierSidemap>,
  isValidationEnabled: boolean,
  nextManualMemoId: Ref<u32>,
  queuedInserts: Pinned<IdMap<InstructionId, Pinned<Instruction>>>,
): void {
  const instr = instructions[instrId];
  const memoDetails = extractManualMemoizationArgs(instr, manualMemo.kind, sidemap, env);
  if (memoDetails === null) return;
  const { fnPlace, depsList, depsLoc } = memoDetails;
  const loc = instructionValueLoc(instructions[instrId].value);
  // Replace the instruction value with the memoization replacement
  const replacement = getManualMemoizationReplacement(fnPlace, loc, manualMemo.kind);
  instructions[instrId].value = replacement;
  if (isValidationEnabled) {
    // Bail out when we encounter manual memoization without inline function expressions
    if (!sidemap.functions.contains(fnPlace.identifier)) {
      const diag = pinned(
        CompilerDiagnostic.new(
          ErrorCategory.UseMemo,
          "Expected the first argument to be an inline function expression",
          "Expected the first argument to be an inline function expression",
        ).withDetail({
          kind: CompilerDiagnosticDetailKind.Error,
          loc: fnPlace.loc,
          message: "Expected the first argument to be an inline function expression",
        }),
      );
      // Match TS behavior: suggestions is [] (empty array), not null
      diag.suggestions = new Vec<CompilerSuggestion>();
      env.recordDiagnostic(diag);
      return;
    }
    const memoDecl =
      manualMemo.kind === ManualMemoKind.UseMemo
        ? pinned(instructions[instrId].lvalue.clone())
        : pinned(new Place(fnPlace.identifier, Effect.Unknown, /* reactive */ false, fnPlace.loc));
    const manualMemoId = nextManualMemoId.value;
    nextManualMemoId.value = (nextManualMemoId.value + 1) >>> 0;
    const [startMarker, finishMarker]: [Pinned<Instruction>, Pinned<Instruction>] = makeManualMemoizationMarkers(
      fnPlace,
      env,
      depsList,
      depsLoc,
      memoDecl,
      manualMemoId,
    );
    queuedInserts.insert(manualMemo.loadInstrId, startMarker);
    queuedInserts.insert(instrId, finishMarker);
  }
}

/**
 * Whether anything in the function can be taken for `useMemo` or `useCallback` by `collectTemporaries`.
 * All else that it collects is read only at a call of one of them.
 */
function mayHaveManualMemo(func: Pinned<HirFunction>): boolean {
  const all = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let found: boolean = false;
  for (const item of all) {
    const found2 = item.instructions.all().some(item2 => {
      const x = func.instructions.room[item2].value;
      if (x.kind === InstructionValueKind.LoadGlobal) {
        const name = getHookDetectionName(x.binding);
        return name !== null && (isText(name, "useMemo") || isText(name, "useCallback"));
      }
      if (x.kind === InstructionValueKind.PropertyLoad && x.property.kind === PropertyLiteralKind.String) {
        const name = x.property.value;
        return isText(name, "useMemo") || isText(name, "useCallback");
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

function collectTemporaries(
  instr: Pinned<Instruction>,
  env: Pinned<Environment>,
  instrId: InstructionId,
  sidemap: Pinned<IdentifierSidemap>,
): void {
  const lvalueId = instr.lvalue.identifier;
  const x = instr.value;
  switch (x.kind) {
    case InstructionValueKind.FunctionExpression:
      sidemap.functions.insert(lvalueId);
      break;
    case InstructionValueKind.LoadGlobal: {
      const binding = x.binding;
      const hookName = getHookDetectionName(binding);
      let detected: boolean = false;
      if (hookName !== null) {
        if (isText(hookName, "useMemo")) {
          sidemap.manualMemos.insert(lvalueId, new ManualMemoCallee(ManualMemoKind.UseMemo, instrId));
          detected = true;
        } else if (isText(hookName, "useCallback")) {
          sidemap.manualMemos.insert(lvalueId, new ManualMemoCallee(ManualMemoKind.UseCallback, instrId));
          detected = true;
        }
      }
      if (!detected && isReactNamespaceBinding(binding, env)) sidemap.react.insert(lvalueId);
      break;
    }
    case InstructionValueKind.PropertyLoad: {
      const { object, property } = x;
      if (sidemap.react.contains(object.identifier) && property.kind === PropertyLiteralKind.String) {
        const propName = property.value;
        if (storeStrEq_267(propName, letters("useMemo"))) {
          sidemap.manualMemos.insert(lvalueId, new ManualMemoCallee(ManualMemoKind.UseMemo, instrId));
        } else if (storeStrEq_267(propName, letters("useCallback"))) {
          sidemap.manualMemos.insert(lvalueId, new ManualMemoCallee(ManualMemoKind.UseCallback, instrId));
        }
      }
      break;
    }
    case InstructionValueKind.ArrayExpression: {
      // Check if all elements are Identifier (Place) - no spreads or holes
      const all = x.elements.all();
      const records = pinned(new Records<Place>());
      const found = all.every(item => {
        const place: Pinned<Place> | null = item.kind === ArrayElementKind.Place ? item.value.clone() : null;
        if (place !== null) records.push(place);
        return place !== null;
      });
      const allPlaces = found ? records : null;
      if (allPlaces !== null) {
        const sourceLocation = instructionValueLoc(instr.value);
        sidemap.maybeDepsLists.insert_2<Pinned<MaybeDepsListInfo>>(lvalueId, new MaybeDepsListInfo(sourceLocation, allPlaces.moved()));
      }
      break;
    }
  }
  const isOptional = sidemap.optionals.contains(lvalueId);
  const maybeDep = collectMaybeMemoDependencies(instr.value, sidemap.maybeDeps, isOptional, env);
  if (maybeDep !== null) {
    // For StoreLocal, also insert under the StoreLocal's lvalue place identifier,
    // matching the TS behavior where collectMaybeMemoDependencies inserts into
    // maybeDeps directly for StoreLocal's target variable.
    const x = instr.value;
    if (x.kind === InstructionValueKind.StoreLocal) {
      const lvalue = x.lvalue;
      sidemap.maybeDeps.insert_2<Pinned<ManualMemoDependency>>(lvalue.place.identifier, maybeDep.clone());
    }
    sidemap.maybeDeps.insert_2<Pinned<ManualMemoDependency>>(lvalueId, maybeDep);
  }
}

/**
 * Collect loads from named variables and property reads into `maybeDeps`.
 * Returns the variable + property reads represented by the instruction value.
 */
export function collectMaybeMemoDependencies(
  value: InstructionValue,
  maybeDeps: Pinned<IdMap<IdentifierId, Pinned<ManualMemoDependency>, Records<ManualMemoDependency>>>,
  optional: boolean,
  env: Pinned<Environment>,
): Pinned<ManualMemoDependency> | null {
  let place: Pinned<Place>;
  switch (value.kind) {
    case InstructionValueKind.LoadGlobal: {
      const { binding, loc } = value;
      return new ManualMemoDependency(
        { kind: ManualMemoDependencyRootKind.Global, identifierName: binding.getName() },
        astAllocVec2<Pinned<DependencyPathEntry>>(),
        loc,
      );
    }
    case InstructionValueKind.PropertyLoad: {
      const { object, property, loc } = value;
      const objectDep = maybeDeps.get(object.identifier);
      if (objectDep !== null) {
        const root = cloneManualMemoDependencyRoot(objectDep.root);
        const path = pinned(recordsOver(recordsMade(objectDep.path.length, i => pinned(objectDep.path.room[i].clone()))));
        path.push(new DependencyPathEntry(property, optional, loc));
        return new ManualMemoDependency(root, path.moved(), loc);
      }
      return null;
    }
    case InstructionValueKind.LoadLocal:
      place = value.place;
      break;
    case InstructionValueKind.LoadContext:
      place = value.place;
      break;
    case InstructionValueKind.StoreLocal: {
      const { lvalue, value: val } = value;
      // Value blocks rely on StoreLocal to populate their return value.
      // We need to track these as optional property chains are valid in
      // source depslists
      const lvalueId = lvalue.place.identifier;
      const rvalueId = val.identifier;
      const aliased = maybeDeps.get(rvalueId);
      if (aliased !== null) {
        const lvalueName = env.identifiers.room[lvalueId].name;
        // Note: we can't insert into maybe_deps here since we only have
        // a shared reference. The caller handles insertion.
        if (!(lvalueName !== null && lvalueName.kind === IdentifierNameKind.Named)) return aliased.clone();
      }
      return null;
    }
    default:
      return null;
  }
  const source = maybeDeps.get(place.identifier);
  if (source !== null) return source.clone();
  const name = env.identifiers.room[place.identifier].name;
  if (name !== null && name.kind === IdentifierNameKind.Named) {
    return new ManualMemoDependency(
      { kind: ManualMemoDependencyRootKind.NamedLocal, value: pinned(place.clone()), constant: false },
      astAllocVec2<Pinned<DependencyPathEntry>>(),
      place.loc,
    );
  }
  return null;
}

function getManualMemoizationReplacement(fnPlace: Pinned<Place>, loc: SourceLocation | null, kind: ManualMemoKind): InstructionValue {
  if (kind === ManualMemoKind.UseMemo) {
    // Replace with Call fn() - invoke the memo function directly
    return {
      kind: InstructionValueKind.CallExpression,
      callee: pinned(fnPlace.clone()),
      args: astAllocVec<PlaceOrSpread>(),
      bunKind: CallKind.Plain,
      loc,
    };
  }
  // Replace with LoadLocal fn - just reference the function
  return {
    kind: InstructionValueKind.LoadLocal,
    place: new Place(fnPlace.identifier, Effect.Unknown, /* reactive */ false, loc),
    loc,
  };
}

function makeManualMemoizationMarkers(
  fnExpr: Pinned<Place>,
  env: Pinned<Environment>,
  depsList: Pinned<Records<ManualMemoDependency>> | null,
  depsLoc: SourceLocation | null,
  memoDecl: Pinned<Place>,
  manualMemoId: u32,
): [Pinned<Instruction>, Pinned<Instruction>] {
  const start = pinned(
    new Instruction(
      /* id */ 0,
      /* lvalue */ createTemporaryPlace(env, fnExpr.loc),
      { kind: InstructionValueKind.StartMemoize, manualMemoId, deps: depsList, depsLoc, hasInvalidDeps: false, loc: fnExpr.loc },
      fnExpr.loc,
      /* effects */ null,
    ),
  );
  const finish = pinned(
    new Instruction(
      /* id */ 0,
      /* lvalue */ createTemporaryPlace(env, fnExpr.loc),
      { kind: InstructionValueKind.FinishMemoize, manualMemoId, decl: pinned(memoDecl.clone()), pruned: false, loc: fnExpr.loc },
      fnExpr.loc,
      /* effects */ null,
    ),
  );
  return [start, finish];
}

function extractManualMemoizationArgs(
  instr: Pinned<Instruction>,
  kind: ManualMemoKind,
  sidemap: Pinned<IdentifierSidemap>,
  env: Pinned<Environment>,
): ExtractedMemoArgs | null {
  const x = instr.value;
  let placeOrSpreads: Lasting<PlaceOrSpread[]>;
  if (x.kind === InstructionValueKind.CallExpression) placeOrSpreads = x.args.all();
  else if (x.kind === InstructionValueKind.MethodCall) placeOrSpreads = x.args.all();
  else return null;
  const kindName = kind === ManualMemoKind.UseMemo ? "useMemo" : "useCallback";
  // Get the first arg (fn)
  const placeOrSpread = placeOrSpreads.length > 0 ? placeOrSpreads[0] : null;
  if (!(placeOrSpread !== null && placeOrSpread.kind === PlaceOrSpreadKind.Place)) {
    const loc = instructionValueLoc(instr.value);
    env.recordDiagnostic(
      CompilerDiagnostic.new(
        ErrorCategory.UseMemo,
        `Expected a callback function to be passed to ${kindName}`,
        kind === ManualMemoKind.UseCallback
          ? "The first argument to useCallback() must be a function to cache"
          : "The first argument to useMemo() must be a function that calculates a result to cache",
      ).withDetail({
        kind: CompilerDiagnosticDetailKind.Error,
        loc,
        message: kind === ManualMemoKind.UseCallback ? "Expected a callback function" : "Expected a memoization function",
      }),
    );
    return null;
  }
  const fnPlace = placeOrSpread.value.clone();
  // Get the second arg (deps list), if present
  const depsListPlace: PlaceOrSpread | null = 1 < placeOrSpreads.length ? placeOrSpreads[1] : null;
  if (depsListPlace === null) return new ExtractedMemoArgs(fnPlace, null, null);
  const depsListId = depsListPlace !== null && depsListPlace.kind === PlaceOrSpreadKind.Place ? depsListPlace.value.identifier : null;
  const maybeDepsList = depsListId !== null ? sidemap.maybeDepsLists.get(depsListId) : null;
  if (maybeDepsList === null) {
    const loc = depsListPlace !== null && depsListPlace.kind === PlaceOrSpreadKind.Place ? depsListPlace.value.loc : instr.loc;
    env.recordDiagnostic(
      CompilerDiagnostic.new(
        ErrorCategory.UseMemo,
        `Expected the dependency list for ${kindName} to be an array literal`,
        `Expected the dependency list for ${kindName} to be an array literal`,
      ).withDetail({
        kind: CompilerDiagnosticDetailKind.Error,
        loc,
        message: `Expected the dependency list for ${kindName} to be an array literal`,
      }),
    );
    return null;
  }
  const depsList = pinned(astAllocVec2<Pinned<ManualMemoDependency>>());
  for (const dep of maybeDepsList.deps.all()) {
    const maybeDep = sidemap.maybeDeps.get(dep.identifier);
    if (maybeDep !== null) {
      depsList.push(maybeDep.clone());
    } else {
      env.recordDiagnostic(
        CompilerDiagnostic.new(
          ErrorCategory.UseMemo,
          "Expected the dependency list to be an array of simple expressions (e.g. `x`, `x.y.z`, `x?.y?.z`)",
          "Expected the dependency list to be an array of simple expressions (e.g. `x`, `x.y.z`, `x?.y?.z`)",
        ).withDetail({
          kind: CompilerDiagnosticDetailKind.Error,
          loc: dep.loc,
          message: "Expected the dependency list to be an array of simple expressions (e.g. `x`, `x.y.z`, `x?.y?.z`)",
        }),
      );
    }
  }
  return new ExtractedMemoArgs(fnPlace, depsList, maybeDepsList.loc);
}

function findOptionalPlaces(func: Pinned<HirFunction>): IdBitSet<IdentifierId> {
  const optionals = pinned(IdBitSet.default<IdentifierId>());
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Optional && terminal.optional) {
      const { test, fallthrough } = terminal;
      let testBlockId: BlockId = test;
      outer2: for (;;) {
        const testBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          testBlockId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!;
        const other = testBlock.terminal;
        switch (other.kind) {
          case TerminalKind.Branch: {
            const { consequent, fallthrough: fallthrough2 } = other;
            if (fallthrough2 === fallthrough) {
              // Found it
              const consequentBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
                func.body.blocks,
                consequent,
                ownPosition,
                idMapEntriesValues_BlockIdBasicBlock,
              )!;
              if (consequentBlock.instructions.length > 0) {
                const lastInstrId = consequentBlock.instructions.room[consequentBlock.instructions.length - 1];
                const lastInstr = func.instructions.room[lastInstrId];
                const x = lastInstr.value;
                if (x.kind === InstructionValueKind.StoreLocal) optionals.insert(x.value.identifier);
              }
              break outer2;
            }
            testBlockId = fallthrough2;
            break;
          }
          case TerminalKind.Optional:
            testBlockId = other.fallthrough;
            break;
          case TerminalKind.Logical:
            testBlockId = other.fallthrough;
            break;
          case TerminalKind.Sequence:
            testBlockId = other.fallthrough;
            break;
          case TerminalKind.Ternary:
            testBlockId = other.fallthrough;
            break;
          case TerminalKind.MaybeThrow:
            testBlockId = other.continuation;
            break;
          default:
            throw new ThrownCompilerDiagnostic(errUnexpectedOptionalTerminal(other));
        }
      }
    }
  }
  return optionals.moved();
}

function errUnexpectedOptionalTerminal(t: Terminal): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(ErrorCategory.Invariant, `Unexpected terminal kind in optional: ${t.kind}`, null);
}

function isKnownReactModule(module: Bytes): boolean {
  "use inline";
  return eqIgnoreAsciiCase(module, letters("react")) || eqIgnoreAsciiCase(module, letters("react-dom"));
}

/**
 * True when `binding` loads the React module object itself (so a subsequent
 * `PropertyLoad` of `useMemo`/`useCallback` should be treated as a manual-memo
 * callee). Matches upstream's `binding.name === 'React'` check plus
 * namespace/default imports from a known React module.
 */
function isReactNamespaceBinding(binding: NonLocalBinding, env: Pinned<Environment>): boolean {
  const kind = binding.kind;
  if (kind.kind === NonLocalKindTag.ImportNamespace) {
    const module = kind.module;
    if (env.config.reactIsKnownByItsModule) return isKnownReactModule(module);
  }
  if (kind.kind === NonLocalKindTag.ImportDefault) {
    const module = kind.module;
    if (env.config.reactIsKnownByItsModule) return isKnownReactModule(module);
  }
  return isText(binding.getName(), "React");
}

/**
 * Returns the name to use for useMemo/useCallback detection, matching the TS
 * behavior of `getGlobalDeclaration` + `getHookKindForType`.
 *
 * - `Global`: use the binding name (matches globals.get(name) in TS)
 * - `ImportSpecifier` from known React module: use the `imported` name
 * - `ImportSpecifier` from unknown module: return None (TS returns a generic
 *   custom hook type with hookKind 'Custom', not 'useMemo'/'useCallback')
 * - `ModuleLocal`: return None (the module's own declaration, whatever its name: TS
 *   returns the custom hook type)
 * - `ImportDefault`/`ImportNamespace` from known React module: use the local name
 * - `ImportDefault`/`ImportNamespace` from unknown module: return None
 */
function getHookDetectionName(binding: NonLocalBinding): Bytes | null {
  const kind = binding.kind;
  let name: Bytes;
  let module: Bytes;
  switch (kind.kind) {
    case NonLocalKindTag.Global:
      return kind.name;
    case NonLocalKindTag.ImportSpecifier: {
      const imported = kind.imported;
      if (isKnownReactModule(kind.module)) return imported;
      return null;
    }
    case NonLocalKindTag.ImportDefault: {
      const { name: name2, module: module2 } = kind;
      name = name2;
      module = module2;
      break;
    }
    case NonLocalKindTag.ImportNamespace: {
      const { name: name2, module: module2 } = kind;
      name = name2;
      module = module2;
      break;
    }
    case NonLocalKindTag.ModuleLocal:
    case NonLocalKindTag.BunOpaque:
      return null;
  }
  if (isKnownReactModule(module)) return name;
  return null;
}

// From src/react_compiler/optimization/drop_manual_memoization.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
