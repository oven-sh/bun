"use on demand";
"use among threads";
import { Ref, isSomeAnd } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { astAllocVec2 } from "../../bun-alloc/index.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { ThrownCompilerError, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type DeclarationId,
  type DependencyPathEntry,
  type EvaluationOrder,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  OfDeclarationId,
  type Place,
  type ReactiveScopeDeclaration,
  ReactiveScopeDependency,
  type ScopeId,
  type Type,
  TypeCase,
  equalsPropertyLiteral,
  evaluationOrderCmp,
} from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  type ReactiveTerminalStatement,
  ReactiveValueKind,
  cloneReactiveStatement,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionTransformTraverseBlock,
  ReactiveFunctionTransformVisitScope,
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitScope,
  ReactiveFunctionVisitorVisitTerminal,
  type Transformed,
  TransformedKind,
  reactiveFunctionVisitorTraverseInstruction_FindLastUsageVisitor2,
  reactiveFunctionVisitorTraverseTerminal_FindLastUsageVisitor2,
  reactiveFunctionVisitorVisitBlock_FindLastUsageVisitor2,
  transformReactiveFunction,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Merges adjacent reactive scopes that share dependencies (invalidate together).
 * TS: `mergeReactiveScopesThatInvalidateTogether`
 */
export function mergeReactiveScopesThatInvalidateTogether(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  // Pass 1: find last usage of each declaration
  const visitor = new FindLastUsageVisitor(env);
  const lastUsage = pinned(IdMap.new<u32>());
  visitReactiveFunction(func, visitor, lastUsage, reactiveFunctionVisitorVisitBlock_FindLastUsageVisitor2);
  // Pass 2+3: merge scopes
  const transform = pinned(new MergeTransform(env, lastUsage.moved(), IdMap.new()));
  let state: Pinned<Records<ReactiveScopeDependency>> | null = null;
  const ref = new Ref<Pinned<Records<ReactiveScopeDependency>> | null>(state);
  try {
    transformReactiveFunction(func, transform, ref);
  } finally {
    state = ref.value;
  }
}

/** TS: `class FindLastUsageVisitor extends ReactiveFunctionVisitor<void>` */
export class FindLastUsageVisitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<IdMap<DeclarationId, EvaluationOrder>>): void {
    const declId = this.env.identifiers.room[place.identifier].declarationId;
    const self = state.entry(declId);
    const at = self.at;
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      self.map.values.push(id);
      at2 = self.map.index.push(self.key);
    }
    if (evaluationOrderCmp(id, self.map.values.room[at2]) > 0) self.map.values.room[at2] = id;
  }
}

/** TS: `class Transform extends ReactiveFunctionTransform<ReactiveScopeDependencies | null>` */
class MergeTransform implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    readonly lastUsage: Inline<Pinned<IdMap<DeclarationId, EvaluationOrder>>>,
    readonly temporaries: Inline<Pinned<IdMap<DeclarationId, DeclarationId>>>,
  ) {}

  reactiveFunctionTransformEnv(this: Pinned<MergeTransform>): Pinned<Environment> {
    return this.env;
  }

  /** TS: `override transformScope(scopeBlock, state)` */
  transformScope(
    this: Pinned<MergeTransform>,
    scope: Pinned<ReactiveScopeBlock>,
    state: Ref<Pinned<Records<ReactiveScopeDependency>> | null>,
  ): Transformed {
    const dependencies = this.env.scopes.room[scope.scope].dependencies;
    const scopeDeps = pinned(
      recordsOver<ReactiveScopeDependency>(recordsMade<ReactiveScopeDependency>(dependencies.length, i => dependencies.room[i].clone())),
    );
    // Save parent state and recurse with this scope's deps as state
    const parentState = state.value;
    state.value = null as Pinned<Records<ReactiveScopeDependency>> | null;
    state.value = recordsOver(recordsMade(scopeDeps.length, i => pinned(scopeDeps.room[i].clone())));
    ReactiveFunctionTransformVisitScope<Pinned<MergeTransform>, Ref<Pinned<Records<ReactiveScopeDependency>> | null>>(this, scope, state);
    // Restore parent state
    state.value = parentState;
    // If parent has deps and they match, flatten the inner scope
    const parentDeps = state.value;
    if (parentDeps !== null) {
      if (areEqualDependencies(parentDeps.all(), scopeDeps.all(), this.env)) {
        const instructions = pinned(scope.instructions.taken());
        return { kind: TransformedKind.ReplaceMany, value: instructions };
      }
    }
    return { kind: TransformedKind.Keep };
  }

  /** TS: `override visitBlock(block, state)` */
  visitBlock(
    this: Pinned<MergeTransform>,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Ref<Pinned<Records<ReactiveScopeDependency>> | null>,
  ): void {
    "use inline";
    // Pass 1: traverse nested (scope flattening handled by transform_scope)
    ReactiveFunctionTransformTraverseBlock<Pinned<MergeTransform>, Ref<Pinned<Records<ReactiveScopeDependency>> | null>>(
      this,
      block,
      state,
    );
    // Pass 2+3: merge consecutive scopes in this block
    this.mergeScopesInBlock(block);
  }

  /** Identify and merge consecutive scopes that invalidate together. */
  mergeScopesInBlock(this: Pinned<MergeTransform>, block: Pinned<Vec<ReactiveStatement>>): void {
    // Pass 2: identify scopes for merging
    let current: Pinned<MergedScope> | null = null;
    const merged = pinned(new Records<MergedScope>());
    const blockLen = block.length;
    for (let i = 0; i < blockLen; i++) {
      const item = block.room[i];
      switch (item.kind) {
        case ReactiveStatementKind.Terminal: {
          // Don't merge across terminals
          const c = current;
          current = null;
          if (c !== null) {
            if (c.to > c.from + 1) merged.push(c);
          }
          break;
        }
        case ReactiveStatementKind.PrunedScope: {
          // Don't merge across pruned scopes
          const c = current;
          current = null;
          if (c !== null) {
            if (c.to > c.from + 1) merged.push(c);
          }
          break;
        }
        case ReactiveStatementKind.Instruction: {
          const instr = item.value;
          const x = instr.value;
          if (x.kind === ReactiveValueKind.Instruction) {
            const iv = x.value;
            switch (iv.kind) {
              case InstructionValueKind.BinaryExpression:
              case InstructionValueKind.ComputedLoad:
              case InstructionValueKind.JSXText:
              case InstructionValueKind.LoadGlobal:
              case InstructionValueKind.LoadLocal:
              case InstructionValueKind.Primitive:
              case InstructionValueKind.PropertyLoad:
              case InstructionValueKind.TemplateLiteral:
              case InstructionValueKind.UnaryExpression:
                if (current !== null) {
                  const lvalue = instr.lvalue;
                  if (lvalue !== null) {
                    const declId = this.env.identifiers.room[lvalue.identifier].declarationId;
                    current.lvalues.insert(declId);
                    const instructionValue = iv as InstructionValue;
                    if (instructionValue.kind === InstructionValueKind.LoadLocal) {
                      const place = instructionValue.place;
                      const srcDecl = this.env.identifiers.room[place.identifier].declarationId;
                      this.temporaries.insert(declId, srcDecl);
                    }
                  }
                }
                break;
              case InstructionValueKind.StoreLocal: {
                const { lvalue, value } = iv;
                const c = current;
                if (c !== null) {
                  if (lvalue.kind === InstructionKind.Const) {
                    // Add the instruction lvalue (if any)
                    const instrLvalue = instr.lvalue;
                    if (instrLvalue !== null) {
                      const declId = this.env.identifiers.room[instrLvalue.identifier].declarationId;
                      c.lvalues.insert(declId);
                    }
                    // Add the StoreLocal's lvalue place
                    const storeDecl = this.env.identifiers.room[lvalue.place.identifier].declarationId;
                    c.lvalues.insert(storeDecl);
                    // Track temporary mapping
                    const valueDecl = this.env.identifiers.room[value.identifier].declarationId;
                    const mapped = this.temporaries.get(valueDecl) ?? valueDecl;
                    this.temporaries.insert(storeDecl, mapped);
                  } else {
                    // Non-const StoreLocal — reset
                    const c = current;
                    current = null;
                    const c2 = c!;
                    if (c2.to > c2.from + 1) merged.push(c2);
                  }
                }
                break;
              }
              default: {
                // Other instructions prevent merging
                const c = current;
                current = null;
                if (c !== null) {
                  if (c.to > c.from + 1) merged.push(c);
                }
              }
            }
          } else {
            // Non-Instruction reactive values prevent merging
            const c = current;
            current = null;
            if (c !== null) {
              if (c.to > c.from + 1) merged.push(c);
            }
          }
          break;
        }
        case ReactiveStatementKind.Scope: {
          const scopeBlock = item.value;
          const nextScopeId = scopeBlock.scope;
          const c = current;
          if (c !== null) {
            const currentScopeId = c.scopeId;
            if (
              canMergeScopes(currentScopeId, nextScopeId, this.env, this.temporaries) &&
              areLvaluesLastUsedByScope(nextScopeId, c.lvalues, this.lastUsage, this.env)
            ) {
              // Merge: extend the current scope's range
              const nextRangeEnd = this.env.scopes.room[nextScopeId].range.end;
              const currentRangeEnd = this.env.scopes.room[currentScopeId].range.end;
              this.env.scopes.room[currentScopeId].range.end = Math.max(currentRangeEnd, nextRangeEnd);
              // Merge declarations from next into current
              const nextDecls = pinned(this.env.scopes.room[nextScopeId].declarations.clone());
              const all = nextDecls.all();
              for (const [key, value] of all) {
                const currentDecls = this.env.scopes.room[currentScopeId].declarations;
                const reactiveScopeDeclarations = currentDecls.all();
                let existing: One<[u32, ReactiveScopeDeclaration]> | null = null;
                for (let i2 = 0; i2 < reactiveScopeDeclarations.length; i2++) {
                  const k = reactiveScopeDeclarations[i2][0];
                  if (k === key) {
                    existing = oneOf(reactiveScopeDeclarations, i2);
                    break;
                  }
                }
                if (existing !== null) existing[0] = [existing[0][0], value];
                else currentDecls.push([key, value]);
              }
              // Prune declarations that are no longer used after the merged scope
              updateScopeDeclarations(currentScopeId, this.lastUsage, this.env);
              c.to = i + 1;
              c.lvalues.places.clear();
              c.lvalues.all.length = 0;
              if (!scopeIsEligibleForMerging(nextScopeId, this.env)) {
                const c = current;
                current = null;
                const c2 = c!;
                if (c2.to > c2.from + 1) merged.push(c2);
              }
            } else {
              // Cannot merge — reset
              const c = current;
              current = null;
              const c2 = c!;
              if (c2.to > c2.from + 1) merged.push(c2);
              // Start new candidate if eligible
              // No current — start new candidate if eligible
              if (scopeIsEligibleForMerging(nextScopeId, this.env))
                current = new MergedScope(nextScopeId, /* from */ i, /* to */ i + 1, /* lvalues */ HashSet.default2(OfDeclarationId));
            }
          } else if (scopeIsEligibleForMerging(nextScopeId, this.env)) {
            current = new MergedScope(nextScopeId, /* from */ i, /* to */ i + 1, /* lvalues */ HashSet.default2(OfDeclarationId));
          }
          break;
        }
      }
    }
    // Flush remaining
    const c = current;
    current = null;
    if (c !== null) {
      if (c.to > c.from + 1) merged.push(c);
    }
    // Pass 3: apply merges
    if (merged.length === 0) return;
    const nextInstructions = pinned(new Vec<ReactiveStatement>());
    let index: usize = 0;
    const allStmts = pinned(block.taken());
    for (const item of merged.all()) {
      // Push everything before the merge range
      while (index < item.from) {
        nextInstructions.push(cloneReactiveStatement(allStmts.room[index]));
        index++;
      }
      // The first item in the merge range must be a scope
      const allStmt = allStmts.room[item.from];
      if (allStmt.kind !== ReactiveStatementKind.Scope) {
        throw new ThrownCompilerError(coldInvariant("MergeConsecutiveScopes: Expected scope at starting index", null, null));
      }
      const mergedScope: Pinned<ReactiveScopeBlock> = allStmt.value.clone();
      index++;
      while (index < item.to) {
        const stmt = allStmts.room[index];
        index++;
        if (stmt.kind === ReactiveStatementKind.Scope) {
          const innerScope = stmt.value;
          const list = pinned(vecOf(innerScope.instructions.all().map(x => cloneReactiveStatement(x))));
          mergedScope.instructions.add(list.all());
          this.env.scopes.room[mergedScope.scope].merged.push(innerScope.scope);
        } else {
          mergedScope.instructions.push(cloneReactiveStatement(stmt));
        }
      }
      nextInstructions.push({ kind: ReactiveStatementKind.Scope, value: mergedScope });
    }
    // Push remaining
    while (index < allStmts.length) {
      nextInstructions.push(cloneReactiveStatement(allStmts.room[index]));
      index++;
    }
    block.become(nextInstructions);
  }
}

class MergedScope implements Value {
  constructor(
    public scopeId: ScopeId,
    public from: usize,
    public to: usize,
    readonly lvalues: Inline<Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>>,
  ) {}

  moved(): MergedScope {
    return new MergedScope(this.scopeId, this.from, this.to, this.lvalues.moved());
  }

  become(this: Pinned<MergedScope>, other: MergedScope): void {
    this.scopeId = other.scopeId;
    this.from = other.from;
    this.to = other.to;
    this.lvalues.become(other.lvalues);
  }
}

/** Updates scope declarations to remove any that are not used after the scope. */
function updateScopeDeclarations(
  scopeId: ScopeId,
  lastUsage: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  env: Pinned<Environment>,
): void {
  const rangeEnd = env.scopes.room[scopeId].range.end;
  env.scopes.room[scopeId].declarations.retain(([id, decl]) => {
    const declDeclarationId = env.identifiers.room[decl.identifier].declarationId;
    const lastUsedAt = lastUsage.get(declDeclarationId);
    if (lastUsedAt !== null) return evaluationOrderCmp(lastUsedAt, rangeEnd) >= 0;
    // If not tracked, keep the declaration (conservative)
    return true;
  });
}

/** Returns whether all lvalues are last used at or before the given scope. */
function areLvaluesLastUsedByScope(
  scopeId: ScopeId,
  lvalues: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  lastUsage: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  env: Pinned<Environment>,
): boolean {
  const rangeEnd = env.scopes.room[scopeId].range.end;
  const iterator: Pinned<Iter<DeclarationId>> = new Iter<DeclarationId>(lvalues.all.all(), 0);
  for (let lvalue: DeclarationId | null = iterator.next(); lvalue !== null; lvalue = iterator.next()) {
    const lastUsedAt = lastUsage.get(lvalue);
    if (lastUsedAt !== null) {
      if (evaluationOrderCmp(lastUsedAt, rangeEnd) >= 0) return false;
    }
  }
  return true;
}

/** Check if two scopes can be merged. */
function canMergeScopes(
  currentId: ScopeId,
  nextId: ScopeId,
  env: Pinned<Environment>,
  temporaries: Pinned<IdMap<DeclarationId, DeclarationId>>,
): boolean {
  const current = env.scopes.room[currentId];
  const next = env.scopes.room[nextId];
  // Don't merge scopes with reassignments
  if (current.reassignments.length !== 0 || next.reassignments.length !== 0) return false;
  // Merge scopes whose dependencies are identical
  if (areEqualDependencies(current.dependencies.all(), next.dependencies.all(), env)) return true;
  // Merge scopes where outputs of current are inputs of next
  // Build synthetic dependencies from current's declarations
  const all = current.declarations.all();
  const currentDeclDeps = pinned(new Records<ReactiveScopeDependency>());
  currentDeclDeps.reserve(all.length);
  for (const [, decl] of all) {
    currentDeclDeps.push(
      new ReactiveScopeDependency(decl.identifier, /* reactive */ true, astAllocVec2<Pinned<DependencyPathEntry>>(), /* loc */ null),
    );
  }
  if (areEqualDependencies(currentDeclDeps.all(), next.dependencies.all(), env)) return true;
  // Check if all next deps have empty paths, always-invalidating types,
  // and correspond to current declarations (possibly through temporaries)
  if (next.dependencies.length !== 0) {
    const reactiveScopeDependencys = next.dependencies.all();
    let found: boolean = true;
    for (const reactiveScopeDependency of reactiveScopeDependencys) {
      let holds: boolean;
      if (reactiveScopeDependency.path.length !== 0) {
        holds = false;
      } else {
        const depType = env.types.room[env.identifiers.room[reactiveScopeDependency.identifier].type_];
        if (!isAlwaysInvalidatingType(depType)) {
          holds = false;
        } else {
          const depDecl = env.identifiers.room[reactiveScopeDependency.identifier].declarationId;
          const found = current.declarations.all().some(([, decl]) => {
            const declDeclId = env.identifiers.room[decl.identifier].declarationId;
            return declDeclId === depDecl || isSomeAnd(temporaries.get(depDecl), declarationId => declarationId === declDeclId);
          });
          holds = found;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (found) return true;
  }
  return false;
}

/** Check if a type is always invalidating (guaranteed to change when inputs change). */
function isAlwaysInvalidatingType(ty: Type): boolean {
  if (ty.kind === TypeCase.Object) {
    const shapeId = ty.shapeId;
    if (
      shapeId !== null &&
      (shapeId === "BuiltInArray" || shapeId === "BuiltInObject" || shapeId === "BuiltInFunction" || shapeId === "BuiltInJsx")
    )
      return true;
    return false;
  }
  if (ty.kind === TypeCase.Function) return true;
  return false;
}

/** Check if two dependency lists are equal. */
function areEqualDependencies(
  a: Lasting<ReactiveScopeDependency[]>,
  b: Lasting<ReactiveScopeDependency[]>,
  env: Pinned<Environment>,
): boolean {
  if (a.length !== b.length) return false;
  for (const item of a) {
    const aDecl = env.identifiers.room[item.identifier].declarationId;
    const found = b.some(x => {
      const bDecl = env.identifiers.room[x.identifier].declarationId;
      return aDecl === bDecl && areEqualPaths(item.path.all(), x.path.all());
    });
    if (!found) return false;
  }
  return true;
}

/** Check if two dependency paths are equal. */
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

/** Check if a scope is eligible for merging with subsequent scopes. */
function scopeIsEligibleForMerging(scopeId: ScopeId, env: Pinned<Environment>): boolean {
  const scope = env.scopes.room[scopeId];
  // No dependencies means output never changes — eligible
  if (scope.dependencies.length === 0) return true;
  return scope.declarations.all().some(([, decl]) => {
    const ty = env.types.room[env.identifiers.room[decl.identifier].type_];
    return isAlwaysInvalidatingType(ty);
  });
}

export class OfFindLastUsageVisitor {
  static traversePrunedScope(
    self: FindLastUsageVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      FindLastUsageVisitor,
      typeof OfFindLastUsageVisitor,
      Pinned<IdMap<DeclarationId, EvaluationOrder>>
    >(self, scope, state, OfFindLastUsageVisitor);
  }

  static visitBlock(
    self: FindLastUsageVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      FindLastUsageVisitor,
      typeof OfFindLastUsageVisitor,
      Pinned<IdMap<DeclarationId, EvaluationOrder>>
    >(self, block, state, OfFindLastUsageVisitor);
  }

  static traverseBlock(
    self: FindLastUsageVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      FindLastUsageVisitor,
      typeof OfFindLastUsageVisitor,
      Pinned<IdMap<DeclarationId, EvaluationOrder>>
    >(self, block, state, OfFindLastUsageVisitor);
  }

  static visitInstruction(
    self: FindLastUsageVisitor,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_FindLastUsageVisitor2,
    );
  }

  static visitScope(
    self: FindLastUsageVisitor,
    scope: Pinned<ReactiveScopeBlock>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitScope<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
      self,
      scope,
      state,
      reactiveFunctionVisitorVisitBlock_FindLastUsageVisitor2,
    );
  }

  static visitPrunedScope(
    self: FindLastUsageVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      FindLastUsageVisitor,
      typeof OfFindLastUsageVisitor,
      Pinned<IdMap<DeclarationId, EvaluationOrder>>
    >(self, scope, state, OfFindLastUsageVisitor);
  }

  static visitTerminal(
    self: FindLastUsageVisitor,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_FindLastUsageVisitor2,
    );
  }
}

// From src/react_compiler/reactive_scopes/merge_reactive_scopes_that_invalidate_together.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
