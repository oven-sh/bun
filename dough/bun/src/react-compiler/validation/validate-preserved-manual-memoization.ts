"use on demand";
"use among threads";
import { Ref, orderOf } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { int, letters } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { astAllocVec2, astAllocVecFromSlice_DependencyPathEntry } from "../../bun-alloc/index.ts";
import { type HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  type CompilerError,
  ErrorCategory,
  type SourceLocation,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  ArrayPatternElementKind,
  type DeclarationId,
  type DependencyPathEntry,
  Effect,
  type Identifier,
  type IdentifierId,
  IdentifierNameKind,
  InstructionKind,
  InstructionValueKind,
  ManualMemoDependency,
  ManualMemoDependencyRootKind,
  ObjectPropertyOrSpreadKind,
  type OfIdentifierId,
  type Pattern,
  PatternKind,
  Place,
  type PropertyLiteral,
  PropertyLiteralKind,
  type ScopeId,
  cloneManualMemoDependencyRoot,
  equalsPropertyLiteral,
  identifierNameValue,
  propertyLiteralFmt,
} from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import { collectMaybeMemoDependencies } from "../optimization/drop-manual-memoization.ts";

/** State tracked during manual memo validation within a StartMemoize..FinishMemoize range. */
class ManualMemoBlockState implements Value {
  constructor(
    /** Reassigned temporaries (declaration_id -> set of identifier ids that were reassigned to it). */
    readonly reassignments: Inline<Pinned<IdMap<DeclarationId, Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>>>,
    /** Source location of the StartMemoize instruction. */
    public loc: SourceLocation | null,
    /** Declarations produced within this manual memo block. */
    readonly decls: Inline<Pinned<IdBitSet<DeclarationId>>>,
    /** Normalized deps from source (useMemo/useCallback dep array). */
    public depsFromSource: Pinned<Records<ManualMemoDependency>> | null,
    /** Manual memo id from StartMemoize. */
    public manualMemoId: u32,
  ) {}

  become(this: Pinned<ManualMemoBlockState>, other: ManualMemoBlockState): void {
    this.reassignments.become(other.reassignments);
    this.loc = other.loc;
    this.decls.become(other.decls);
    this.depsFromSource = other.depsFromSource;
    this.manualMemoId = other.manualMemoId;
  }
}

/** Top-level visitor state. */
class VisitorState implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    public manualMemoState: Pinned<ManualMemoBlockState> | null,
    /** Completed (non-pruned) scope IDs. */
    readonly scopes: Inline<Pinned<IdBitSet<ScopeId>>>,
    /** Completed pruned scope IDs. */
    readonly prunedScopes: Inline<Pinned<IdBitSet<ScopeId>>>,
    /** Map from identifier ID to its normalized manual memo dependency. */
    readonly temporaries: Inline<Pinned<IdMap<IdentifierId, Pinned<ManualMemoDependency>, Records<ManualMemoDependency>>>>,
  ) {}
}

/**
 * Validate that manual memoization (useMemo/useCallback) is preserved.
 *
 * Walks the reactive function looking for StartMemoize/FinishMemoize instructions
 * and checks that:
 * 1. Dependencies' scopes have completed before the memo block starts
 * 2. Memoized values are actually within scopes (not unmemoized)
 * 3. Inferred scope dependencies match the source dependencies
 */
export function validatePreservedManualMemoization(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const state = pinned(
    new VisitorState(
      env,
      /* manualMemoState */ null,
      /* scopes */ IdBitSet.default(),
      /* prunedScopes */ IdBitSet.default(),
      /* temporaries */ IdMap.new_2(),
    ),
  );
  visitBlock(func.body, state);
}

function isNamed(ident: Pinned<Identifier>): boolean {
  "use inline";
  const name = ident.name;
  if (name !== null && name.kind === IdentifierNameKind.Named) return true;
  return false;
}

function visitBlock(block: Pinned<Vec<ReactiveStatement>>, state: Pinned<VisitorState>): void {
  if (!state.env.hasStack()) return;
  for (const stmt of block.all()) visitStatement(stmt, state);
}

function visitStatement(stmt: ReactiveStatement, state: Pinned<VisitorState>): void {
  switch (stmt.kind) {
    case ReactiveStatementKind.Instruction: {
      const instr = stmt.value;
      visitInstruction(instr, state);
      return;
    }
    case ReactiveStatementKind.Terminal: {
      const terminal = stmt.value;
      visitTerminal(terminal, state);
      return;
    }
    case ReactiveStatementKind.Scope: {
      const scopeBlock = stmt.value;
      visitScope(scopeBlock, state);
      return;
    }
    case ReactiveStatementKind.PrunedScope: {
      const pruned = stmt.value;
      visitPrunedScope(pruned, state);
      return;
    }
  }
}

function visitTerminal(terminal: Pinned<ReactiveTerminalStatement>, state: Pinned<VisitorState>): void {
  const terminal2 = terminal.terminal;
  let loopBlock: Pinned<Vec<ReactiveStatement>>;
  switch (terminal2.kind) {
    case ReactiveTerminalKind.If: {
      const { consequent, alternate } = terminal2;
      visitBlock(consequent, state);
      if (alternate !== null) {
        visitBlock(alternate, state);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch:
      for (const case2 of terminal2.cases.all()) {
        const block = case2.block;
        if (block !== null) visitBlock(block, state);
      }
      return;
    case ReactiveTerminalKind.For:
      loopBlock = terminal2.loopBlock;
      break;
    case ReactiveTerminalKind.ForOf:
      loopBlock = terminal2.loopBlock;
      break;
    case ReactiveTerminalKind.ForIn:
      loopBlock = terminal2.loopBlock;
      break;
    case ReactiveTerminalKind.While:
      loopBlock = terminal2.loopBlock;
      break;
    case ReactiveTerminalKind.DoWhile:
      loopBlock = terminal2.loopBlock;
      break;
    case ReactiveTerminalKind.Label:
      visitBlock(terminal2.block, state);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handler } = terminal2;
      visitBlock(block, state);
      visitBlock(handler, state);
      return;
    }
    default:
      return;
  }
  visitBlock(loopBlock, state);
}

function visitScope(scopeBlock: Pinned<ReactiveScopeBlock>, state: Pinned<VisitorState>): void {
  // Traverse the scope's instructions first
  visitBlock(scopeBlock.instructions, state);
  // After traversing, validate scope dependencies against manual memo deps
  const memoState = state.manualMemoState;
  if (memoState !== null) {
    const depsFromSource = memoState.depsFromSource;
    if (depsFromSource !== null) {
      const env = state.env;
      const scope = env.scopes.room[scopeBlock.scope];
      for (const dependency of scope.dependencies.all()) {
        validateInferredDep(
          dependency.identifier,
          dependency.path.all(),
          state.temporaries,
          memoState.decls,
          depsFromSource.all(),
          env.identifiers.all(),
          env.errors,
          memoState.loc,
        );
      }
    }
  }
  // Mark scope and merged scopes as completed
  const scope = state.env.scopes.room[scopeBlock.scope];
  state.scopes.insert(scopeBlock.scope);
  for (const mergedId of scope.merged.all()) state.scopes.insert(mergedId);
}

function visitPrunedScope(pruned: Pinned<PrunedReactiveScopeBlock>, state: Pinned<VisitorState>): void {
  visitBlock(pruned.instructions, state);
  state.prunedScopes.insert(pruned.scope);
}

function visitInstruction(instr: Pinned<ReactiveInstruction>, state: Pinned<VisitorState>): void {
  // Record temporaries and deps in the instruction's value
  recordTemporaries(instr, state);
  const x = instr.value;
  switch (x.kind) {
    case ReactiveValueKind.Instruction: {
      const x2 = x.value;
      switch (x2.kind) {
        case InstructionValueKind.StartMemoize: {
          const { manualMemoId, deps, hasInvalidDeps } = x2;
          // TS: CompilerError.invariant(state.manualMemoState == null, ...)
          if (state.manualMemoState !== null) return;
          // TS: if (value.hasInvalidDeps === true) { return; }
          if (hasInvalidDeps) return;
          const depsFromSource: Pinned<Records<ManualMemoDependency>> | null =
            deps !== null ? recordsOver(recordsMade(deps.length, i => pinned(deps.room[i].clone()))) : null;
          const next = new ManualMemoBlockState(
            /* reassignments */ IdMap.new(),
            instr.loc,
            /* decls */ IdBitSet.default(),
            depsFromSource,
            manualMemoId,
          );
          state.manualMemoState = next;
          // Check that each dependency's scope has completed before the memo
          // TS: for (const {identifier, loc} of eachInstructionValueOperand(value))
          if (deps !== null) {
            for (const dep of deps.all()) {
              const root = dep.root;
              if (root.kind !== ManualMemoDependencyRootKind.NamedLocal) continue;
              const place = root.value;
              const ident = state.env.identifiers.room[place.identifier];
              const scopeId = ident.scope;
              if (scopeId !== null) {
                if (!state.scopes.contains(scopeId) && !state.prunedScopes.contains(scopeId))
                  recordDepMutatedLaterError(place.loc, state.env);
              }
            }
            return;
          }
          return;
        }
        case InstructionValueKind.FinishMemoize: {
          const { decl, pruned, manualMemoId } = x2;
          if (state.manualMemoState === null) return;
          // TS: CompilerError.invariant(state.manualMemoState.manualMemoId === value.manualMemoId, ...)
          const manualMemoState: Pinned<ManualMemoBlockState> | null = state.manualMemoState;
          if (manualMemoState !== null ? manualMemoState.manualMemoId !== manualMemoId : true) {
            state.manualMemoState = null as Pinned<ManualMemoBlockState> | null;
            // StartMemoize had invalid deps, skip validation
            return;
          }
          const memoState = state.manualMemoState;
          state.manualMemoState = null as Pinned<ManualMemoBlockState> | null;
          if (!pruned) {
            // Check if the declared value is unmemoized
            const declIdent = state.env.identifiers.room[decl.identifier];
            if (declIdent.scope === null) {
              // If the manual memo was inlined (useMemo -> IIFE), check reassignments
              const hashSet = memoState.reassignments.get(declIdent.declarationId);
              let identifierIds: Pinned<Vec<IdentifierId>> | null;
              if (hashSet !== null) {
                const iterator: Pinned<Iter<IdentifierId>> = new Iter<IdentifierId>(hashSet.all.all(), 0);
                const all = pinned(new Vec<u32>());
                for (let next: IdentifierId | null = iterator.next(); next !== null; next = iterator.next()) all.push(next);
                identifierIds = all;
              } else {
                identifierIds = null;
              }
              const declsToCheck = identifierIds !== null ? identifierIds : pinned(vecOf<u32>([decl.identifier]));
              for (const id of declsToCheck.all()) {
                if (isUnmemoized(id, state.scopes, state.env.identifiers.all())) recordUnmemoizedError(decl.loc, state.env);
              }
              return;
            }
            // Single identifier with scope
            if (isUnmemoized(decl.identifier, state.scopes, state.env.identifiers.all())) {
              recordUnmemoizedError(decl.loc, state.env);
              return;
            }
            return;
          }
          return;
        }
        case InstructionValueKind.StoreLocal: {
          const { lvalue, value } = x2;
          // Track reassignments from inlining of manual memo
          if (state.manualMemoState !== null && lvalue.kind === InstructionKind.Reassign) {
            const declId = state.env.identifiers.room[lvalue.place.identifier].declarationId;
            state.manualMemoState.reassignments.entry(declId).orDefaultHashSet().insert(value.identifier);
            return;
          }
          return;
        }
        case InstructionValueKind.LoadLocal: {
          const place = x2.place;
          if (state.manualMemoState !== null) {
            const placeIdent = state.env.identifiers.room[place.identifier];
            const lvalue = instr.lvalue;
            if (lvalue !== null) {
              const lvalueIdent = state.env.identifiers.room[lvalue.identifier];
              if (placeIdent.scope !== null && lvalueIdent.scope === null) {
                state.manualMemoState.reassignments.entry(lvalueIdent.declarationId).orDefaultHashSet().insert(place.identifier);
                return;
              }
              return;
            }
            return;
          }
          return;
        }
      }
      break;
    }
  }
}

function recordDepMutatedLaterError(loc: SourceLocation | null, env: Pinned<Environment>): void {
  "use cold";
  const diag = pinned(
    CompilerDiagnostic.new(
      ErrorCategory.PreserveManualMemo,
      "Existing memoization could not be preserved",
      "React Compiler has skipped optimizing this component because the existing manual memoization could not be preserved. This dependency may be mutated later, which could cause the value to change unexpectedly",
    ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "This dependency may be modified later" }),
  );
  env.recordDiagnostic(diag);
}

function recordUnmemoizedError(loc: SourceLocation | null, env: Pinned<Environment>): void {
  "use cold";
  const diag = pinned(
    CompilerDiagnostic.new(
      ErrorCategory.PreserveManualMemo,
      "Existing memoization could not be preserved",
      "React Compiler has skipped optimizing this component because the existing manual memoization could not be preserved. This value was memoized in source but not in compilation output",
    ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Could not preserve existing memoization" }),
  );
  env.recordDiagnostic(diag);
}

/**
 * Record temporaries from an instruction.
 * TS: `recordTemporaries`
 */
function recordTemporaries(instr: Pinned<ReactiveInstruction>, state: Pinned<VisitorState>): void {
  const lvalue = instr.lvalue;
  const lvId = lvalue !== null ? lvalue.identifier : null;
  if (lvId !== null) {
    if (state.temporaries.containsKey(lvId)) return;
  }
  const instrLvalue = instr.lvalue;
  if (instrLvalue !== null) {
    const lvIdent = state.env.identifiers.room[instrLvalue.identifier];
    if (isNamed(lvIdent) && state.manualMemoState !== null) state.manualMemoState.decls.insert(lvIdent.declarationId);
  }
  // Record deps from the instruction value first (before setting lvalue temporary)
  recordDepsInValue(instr.value, state);
  // Then set the lvalue temporary (TS always sets this, even for unnamed lvalues)
  const lvalue2 = instr.lvalue;
  if (lvalue2 !== null) {
    state.temporaries.insert_2<Pinned<ManualMemoDependency>>(
      lvalue2.identifier,
      new ManualMemoDependency(
        { kind: ManualMemoDependencyRootKind.NamedLocal, value: pinned(lvalue2.clone()), constant: false },
        astAllocVec2<Pinned<DependencyPathEntry>>(),
        lvalue2.loc,
      ),
    );
  }
}

/**
 * Record dependencies from a reactive value.
 * TS: `recordDepsInValue`
 */
function recordDepsInValue(value: ReactiveValue, state: Pinned<VisitorState>): void {
  if (!state.env.hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: value2 } = value;
      for (const instruction of instructions.all()) visitInstruction(instruction, state);
      recordDepsInValue(value2.value, state);
      return;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      recordDepsInValue(inner.value, state);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      recordDepsInValue(test.value, state);
      recordDepsInValue(consequent.value, state);
      recordDepsInValue(alternate.value, state);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      recordDepsInValue(left.value, state);
      recordDepsInValue(right.value, state);
      return;
    }
    case ReactiveValueKind.Instruction: {
      const iv = value.value;
      // TS: collectMaybeMemoDependencies(value, this.temporaries, false)
      // Upstream calls this for its side-effect: for StoreLocal whose
      // lvalue.place is an unnamed temporary, it inserts
      // `lvalue.place.id -> aliased rvalue dep` into `temporaries`.
      if (iv.kind === InstructionValueKind.StoreLocal) {
        const lvalue = iv.lvalue;
        const dep = collectMaybeMemoDependencies(iv, state.temporaries, false, state.env);
        if (dep !== null) state.temporaries.insert_2<Pinned<ManualMemoDependency>>(lvalue.place.identifier, dep);
      }
      // TS: if (value.kind === 'StoreLocal' || value.kind === 'StoreContext' || value.kind === 'Destructure')
      if (iv.kind === InstructionValueKind.StoreLocal || iv.kind === InstructionValueKind.StoreContext) {
        const lvalue = iv.lvalue;
        const ident = state.env.identifiers.room[lvalue.place.identifier];
        const declId = ident.declarationId;
        const named = isNamed(ident);
        const memoState = state.manualMemoState;
        if (memoState !== null) memoState.decls.insert(declId);
        if (named) {
          state.temporaries.insert_2<Pinned<ManualMemoDependency>>(
            lvalue.place.identifier,
            new ManualMemoDependency(
              { kind: ManualMemoDependencyRootKind.NamedLocal, value: pinned(lvalue.place.clone()), constant: false },
              astAllocVec2<Pinned<DependencyPathEntry>>(),
              lvalue.place.loc,
            ),
          );
          return;
        }
        return;
      }
      if (iv.kind === InstructionValueKind.Destructure) {
        for (const place of destructureLvaluePlaces(iv.lvalue.pattern).all()) {
          const ident = state.env.identifiers.room[place.identifier];
          const declId = ident.declarationId;
          const named = isNamed(ident);
          const memoState = state.manualMemoState;
          if (memoState !== null) memoState.decls.insert(declId);
          if (named) {
            state.temporaries.insert_2<Pinned<ManualMemoDependency>>(
              place.identifier,
              new ManualMemoDependency(
                { kind: ManualMemoDependencyRootKind.NamedLocal, value: pinned(place.clone()), constant: false },
                astAllocVec2<Pinned<DependencyPathEntry>>(),
                place.loc,
              ),
            );
          }
        }
        return;
      }
      return;
    }
  }
}

/** Get lvalue places from a Destructure pattern. */
function destructureLvaluePlaces(pattern: Pattern): Vec<Pinned<Place>> {
  const result = pinned(new Vec<Pinned<Place>>());
  if (pattern.kind === PatternKind.Array) {
    const arr = pattern.value;
    for (const item of arr.items.all()) {
      switch (item.kind) {
        case ArrayPatternElementKind.Place: {
          const place = item.value;
          result.push(place);
          break;
        }
        case ArrayPatternElementKind.Spread: {
          const spread = item.value;
          result.push(spread.place);
          break;
        }
        case ArrayPatternElementKind.Hole:
          break;
      }
    }
  } else {
    const obj = pattern.value;
    for (const entry of obj.properties.all()) {
      if (entry.kind === ObjectPropertyOrSpreadKind.Property) {
        const prop = entry.value;
        result.push(prop.place);
      } else {
        const spread = entry.value;
        result.push(spread.place);
      }
    }
  }
  return result.moved();
}

/** Check if an identifier is unmemoized (has a scope that hasn't completed). */
function isUnmemoized(id: IdentifierId, completedScopes: Pinned<IdBitSet<ScopeId>>, identifiers: Lasting<Identifier[]>): boolean {
  const ident = identifiers[id];
  const scopeId = ident.scope;
  if (scopeId !== null) return !completedScopes.contains(scopeId);
  return false;
}

function compareDependencyResultCmp(self: CompareDependencyResult, other: CompareDependencyResult): int {
  return orderOf(self, other);
}

const enum CompareDependencyResult {
  Ok,
  RootDifference,
  PathDifference,
  Subpath,
  RefAccessDifference,
}

function compareDeps(
  inferred: Pinned<ManualMemoDependency>,
  source: Pinned<ManualMemoDependency>,
  identifiers: Lasting<Identifier[]>,
): CompareDependencyResult {
  const root = inferred.root;
  const sourceRoot = source.root;
  if (root.kind === ManualMemoDependencyRootKind.Global && sourceRoot.kind === ManualMemoDependencyRootKind.Global) {
    if (!storeStrEq_267(root.identifierName, sourceRoot.identifierName)) return CompareDependencyResult.RootDifference;
  } else if (root.kind === ManualMemoDependencyRootKind.NamedLocal && sourceRoot.kind === ManualMemoDependencyRootKind.NamedLocal) {
    const a = root.value;
    const b = sourceRoot.value;
    // Bun's arena HIR can hold distinct IdentifierIds for the same source
    // variable, so compare by declaration_id.
    if (!(a.identifier === b.identifier || identifiers[a.identifier].declarationId === identifiers[b.identifier].declarationId))
      return CompareDependencyResult.RootDifference;
  } else {
    return CompareDependencyResult.RootDifference;
  }
  const minLen = Math.min(inferred.path.length, source.path.length);
  let isSubpath: boolean = true;
  for (let i = 0; i < minLen; i++) {
    if (!equalsPropertyLiteral(inferred.path.room[i].property, source.path.room[i].property)) {
      isSubpath = false;
      break;
    }
    if (inferred.path.room[i].optional !== source.path.room[i].optional) return CompareDependencyResult.PathDifference;
  }
  const holds =
    isSubpath &&
    (source.path.length === inferred.path.length ||
      (inferred.path.length >= source.path.length && !inferred.path.all().some(x => isCurrentProp(x.property))));
  if (holds) return CompareDependencyResult.Ok;
  if (isSubpath) {
    if (source.path.all().some(x => isCurrentProp(x.property)) || inferred.path.all().some(x => isCurrentProp(x.property)))
      return CompareDependencyResult.RefAccessDifference;
    return CompareDependencyResult.Subpath;
  }
  return CompareDependencyResult.PathDifference;
}

function isCurrentProp(prop: PropertyLiteral): boolean {
  "use inline";
  if (prop.kind === PropertyLiteralKind.String) {
    if (storeStrEq_267(prop.value, letters("current"))) return true;
  }
  return false;
}

function writeIdentifierName(out: Ref<string>, ident: Pinned<Identifier>): void {
  const name = ident.name;
  let x: true | null;
  if (name !== null) {
    out.value = out.value + `${asUtf8(identifierNameValue(name))}`;
    x = true;
  } else {
    out.value = out.value + "[unnamed]";
    x = true;
  }
}

function writeDepPath(out: Ref<string>, path: Lasting<DependencyPathEntry[]>): void {
  "use inline";
  for (const item of path) {
    out.value += item.optional ? "?." : ".";
    out.value = out.value + `${formatted(f => propertyLiteralFmt(item.property, f))}`;
  }
}

/** Write a reactive scope dependency (e.g., `x.a.b?.c`) */
function writeScopeDependency(
  out: Ref<string>,
  depId: IdentifierId,
  depPath: Lasting<DependencyPathEntry[]>,
  identifiers: Lasting<Identifier[]>,
): void {
  writeIdentifierName(out, identifiers[depId]);
  writeDepPath(out, depPath);
}

/** Write a manual memo dependency for error messages. */
function writeManualMemoDependency(out: Ref<string>, dep: Pinned<ManualMemoDependency>, identifiers: Lasting<Identifier[]>): void {
  const root = dep.root;
  if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
    writeIdentifierName(out, identifiers[root.value.identifier]);
  } else {
    const identifierName = root.identifierName;
    out.value = out.value + `${asUtf8(identifierName)}`;
  }
  writeDepPath(out, dep.path.all());
}

function getCompareDependencyResultDescription(result: CompareDependencyResult): string {
  switch (result) {
    case CompareDependencyResult.Ok:
      return "Dependencies equal";
    case CompareDependencyResult.RootDifference:
    case CompareDependencyResult.PathDifference:
      return "Inferred different dependency than source";
    case CompareDependencyResult.RefAccessDifference:
      return "Differences in ref.current access";
    default:
      return "Inferred less specific property than source";
  }
}

/**
 * Validate that an inferred dependency matches a source dependency or was produced
 * within the manual memo block.
 */
function validateInferredDep(
  depId: IdentifierId,
  depPath: Lasting<DependencyPathEntry[]>,
  temporaries: Pinned<IdMap<IdentifierId, Pinned<ManualMemoDependency>, Records<ManualMemoDependency>>>,
  declsWithinMemoBlock: Pinned<IdBitSet<DeclarationId>>,
  validDepsInMemoBlock: Lasting<ManualMemoDependency[]>,
  identifiers: Lasting<Identifier[]>,
  errors: Pinned<CompilerError>,
  memoLocation: SourceLocation | null,
): void {
  // Normalize the dependency through temporaries
  const temp = temporaries.get(depId);
  let normalizedDep: Pinned<ManualMemoDependency>;
  if (temp !== null) {
    const path = pinned(recordsOver(recordsMade(temp.path.length, i => pinned(temp.path.room[i].clone()))));
    for (const item of depPath) path.push(item.clone());
    normalizedDep = new ManualMemoDependency(cloneManualMemoDependencyRoot(temp.root), path.moved(), temp.loc);
  } else {
    const ident = identifiers[depId];
    // TS: CompilerError.invariant(dep.identifier.name?.kind === 'named', ...)
    if (!isNamed(ident)) return;
    normalizedDep = new ManualMemoDependency(
      {
        kind: ManualMemoDependencyRootKind.NamedLocal,
        value: new Place(/* identifier */ depId, Effect.Read, /* reactive */ false, ident.loc),
        constant: false,
      },
      astAllocVecFromSlice_DependencyPathEntry(depPath),
      ident.loc,
    );
  }
  // Check if the dep was declared within the memo block
  const root = normalizedDep.root;
  if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
    const ident = identifiers[root.value.identifier];
    if (declsWithinMemoBlock.contains(ident.declarationId)) return;
  }
  // Compare against each valid source dependency
  let errorDiagnostic: CompareDependencyResult | null = null;
  for (const item of validDepsInMemoBlock) {
    const compareDependencyResult = compareDeps(normalizedDep, item, identifiers);
    if (compareDependencyResult === CompareDependencyResult.Ok) return;
    const prev: CompareDependencyResult | null = errorDiagnostic;
    errorDiagnostic =
      prev !== null
        ? compareDependencyResultCmp(compareDependencyResult, prev) < 0
          ? prev
          : compareDependencyResult
        : compareDependencyResult;
  }
  recordDepMismatchError(depId, depPath, validDepsInMemoBlock, errorDiagnostic, memoLocation, identifiers, errors);
}

function recordDepMismatchError(
  depId: IdentifierId,
  depPath: Lasting<DependencyPathEntry[]>,
  validDepsInMemoBlock: Lasting<ManualMemoDependency[]>,
  errorDiagnostic: CompareDependencyResult | null,
  memoLocation: SourceLocation | null,
  identifiers: Lasting<Identifier[]>,
  errors: Pinned<CompilerError>,
): void {
  "use cold";
  const ident = identifiers[depId];
  let description: string = "";
  description +=
    "React Compiler has skipped optimizing this component because the existing manual memoization could not be preserved. The inferred dependencies did not match the manually specified dependencies, which could cause the value to change more or less frequently than expected.";
  if (isNamed(ident)) {
    // Use the original dep_id/dep_path (matching TS prettyPrintScopeDependency(dep))
    description += " The inferred dependency was `";
    const ref = new Ref<string>(description);
    writeScopeDependency(ref, depId, depPath, identifiers);
    description = ref.value;
    description += "`, but the source dependencies were [";
    for (let i = 0; i < validDepsInMemoBlock.length; i++) {
      const d = validDepsInMemoBlock[i];
      if (i > 0) description += ", ";
      const ref = new Ref<string>(description);
      writeManualMemoDependency(ref, d, identifiers);
      description = ref.value;
    }
    description += "]. ";
    description +=
      errorDiagnostic !== null ? getCompareDependencyResultDescription(errorDiagnostic) : "Inferred dependency not present in source";
  }
  const diag = pinned(
    CompilerDiagnostic.new(ErrorCategory.PreserveManualMemo, "Existing memoization could not be preserved", description).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: memoLocation,
      message: "Could not preserve existing manual memoization",
    }),
  );
  errors.pushDiagnostic(diag);
}

// From src/react_compiler/validation/validate_preserved_manual_memoization.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
